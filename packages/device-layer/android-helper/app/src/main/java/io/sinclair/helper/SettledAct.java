package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * POST /act (specs/0011): 조작하고, 화면이 잠잠해지면 그 화면(트리·앞 화면 앱·키보드)을 한 번에 돌려준다. 호스트가 여러 번 오가며 묻던 것을 기기 안에서 한다.
 *
 * 누르기 직전에 화면을 다시 읽는다. 호스트가 본 뒤로 뼈대가 달라졌거나 누를 것이 그 자리에 없으면 **누르지 않고** outcome=moved 로 지금 화면을 돌려준다:
 * 배치가 바뀐 화면을 옛 자리로 누르면 다른 버튼이 눌린다.
 */
final class SettledAct {
    /** 화면 높이의 이만큼은 되어야 화면 키보드로 본다(도구 막대만 있는 입력기 창은 아니다) */
    private static final double KEYBOARD_MIN_HEIGHT = 0.12;
    private static final long MAX_TOTAL_MS = 4_500L;

    /** 호스트에 마지막으로 준 화면(/dump·/snapshot 으로 준 것도). 요청은 한 번에 하나만 온다(디바이스 레이어가 기기마다 줄 세운다) */
    private static volatile JSONObject given;

    static JSONObject give(JSONObject tree) { given = tree; return tree; }

    private SettledAct() {}

    static final class Reply {
        final int status;
        final JSONObject body;
        Reply(int status, JSONObject body) { this.status = status; this.body = body; }
    }

    static synchronized Reply run(AccessibilityService service, JSONObject a) throws Exception {
        String kind = a.getString("kind");
        long changeMs = a.getLong("changeMs"), quietMs = a.getLong("quietMs"), totalMs = Math.min(a.getLong("totalMs"), MAX_TOTAL_MS);
        ScreenEvents.use(service);
        Settle.Screen screen = new Settle.Screen() {
            @Override public long now() { return SystemClock.uptimeMillis(); }
            @Override public long lastEventAt() { return ScreenEvents.lastAt(); }
            @Override public long events() { return ScreenEvents.count(); }
            @Override public JSONObject dump() throws Exception { return new TreeDumper(service).dumpActiveWindow(); }
            @Override public void await(long ms) throws InterruptedException { ScreenEvents.await(ms); }
        };
        Settle.Before then = new Settle.Before(screen, quietMs);
        JSONObject before = kind.equals("wait") && given != null ? given : screen.dump();
        if (!kind.equals("wait")) {
            boolean loose = a.optBoolean("loose", false);
            boolean moved = !loose && given != null && !Settle.bones(given).equals(Settle.bones(before));
            float x = 0, y = 0;
            if (kind.equals("tap")) {
                JSONObject target = find(before, a.getJSONObject("expect"));
                if (target == null) moved = true;
                else {
                    JSONObject r = target.getJSONObject("rect");
                    x = r.getInt("x") + r.getInt("width") / 2f;
                    y = r.getInt("y") + r.getInt("height") / 2f;
                }
            }
            if (moved) return new Reply(200, reply(service, before).put("outcome", "moved").put("changed", true));
            then = new Settle.Before(screen, quietMs);
            AccessibilityInput.Outcome done;
            switch (kind) {
                case "tap": done = AccessibilityInput.tap(service, x, y); break;
                case "swipe":
                    done = AccessibilityInput.swipe(service, (float) a.getDouble("fromX"), (float) a.getDouble("fromY"), (float) a.getDouble("toX"), (float) a.getDouble("toY"), a.getLong("durationMs"), 0L);
                    break;
                case "back": done = AccessibilityInput.back(service); break;
                default: throw new JSONException("알 수 없는 kind: " + kind);
            }
            if (!done.ok) return new Reply(done.covered ? 423 : 409, new JSONObject().put("ok", false).put("detail", done.detail));
        }
        Settle.Result r = Settle.run(screen, then, before, changeMs, quietMs, totalMs);
        JSONObject tree = r.tree;
        JSONObject captured = new JSONObject();
        if (a.optBoolean("capture", false)) {
            // 그림은 지금 화면을 잡기만 하고 압축은 뒤에서 한다(호스트는 다음 조작을 하며 /capture 로 받아 간다)
            Captures.Taken t = Captures.take(service, screen::dump);
            tree = t.tree;
            if (t.id > 0) captured.put("captureId", t.id);
        }
        JSONObject out = reply(service, tree).put("outcome", "done").put("changed", r.changed).put("quiet", r.quiet);
        if (r.changedAfterMs >= 0) out.put("changedAfterMs", r.changedAfterMs);
        if (captured.has("captureId")) out.put("captureId", captured.getInt("captureId"));
        return new Reply(200, out);
    }

    /** 화면과 함께 앞 화면 앱·키보드. 모르면 뺀다(호스트가 따로 묻는다) */
    private static JSONObject reply(AccessibilityService service, JSONObject tree) throws JSONException {
        JSONObject o = new JSONObject().put("root", give(tree));
        AccessibilityNodeInfo active = service.getRootInActiveWindow();
        if (active != null && active.getPackageName() != null) o.put("app", active.getPackageName().toString());
        Rect screen = new Rect(), b = new Rect();
        boolean keyboard = false;
        for (AccessibilityWindowInfo w : service.getWindows()) { w.getBoundsInScreen(b); screen.union(b); }
        for (AccessibilityWindowInfo w : service.getWindows()) {
            if (w.getType() != AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
            w.getBoundsInScreen(b);
            if (b.height() >= screen.height() * KEYBOARD_MIN_HEIGHT) keyboard = true;
        }
        if (!screen.isEmpty()) o.put("keyboardShown", keyboard);
        return o;
    }

    /** 호스트가 누르려던 바로 그것: 역할·이름·글자·id 와 자리가 모두 같은 노드 */
    static JSONObject find(JSONObject n, JSONObject expect) {
        JSONObject r = n.optJSONObject("rect"), e = expect.optJSONObject("rect");
        boolean same = r != null && e != null;
        for (String k : new String[] { "x", "y", "width", "height" }) same = same && r.optInt(k) == e.optInt(k);
        for (String k : new String[] { "role", "name", "text", "testId" }) same = same && n.optString(k).equals(expect.optString(k));
        if (same) return n;
        JSONArray c = n.optJSONArray("children");
        if (c != null) for (int i = 0; i < c.length(); i++) {
            JSONObject found = find(c.optJSONObject(i), expect);
            if (found != null) return found;
        }
        return null;
    }
}
