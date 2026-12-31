package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 접근성 트리를 packages/protocol 의 SemanticNode 모양으로 직렬화한다.
 * ref 는 이 dump 안에서만 유효한 DFS 순번(@e0, @e1, …)이다.
 */
final class TreeDumper {
    /** 재귀 깊이 상한. 실제 앱 트리는 30 안팎이고, 순환이나 비정상 트리에서 스택 오버플로를 막는다. */
    private static final int MAX_DEPTH = 64;
    private final AccessibilityService service;
    /** 갓 열린 WebView 의 내용을 기다리는 상한. 실기(SM-F936N)에서는 첫 읽기 뒤 350ms 안에 왔다. */
    private static final long WEB_CONTENT_WAIT_MS = 600L;
    /** 기다려도 빈 WebView(정말 빈 페이지, 로딩 중)였으면 이 동안은 다시 기다리지 않는다. */
    private static final long WEB_CONTENT_BACKOFF_MS = 5_000L;
    private static volatile long webGaveUpAt = -WEB_CONTENT_BACKOFF_MS;
    private int nextRef = 0;
    private boolean emptyWebView = false;
    /** 지금 WebView 안이면 1 이상 */
    private int webDepth = 0;
    /** 보이지 않는 노드 안을 들여다보는 횟수의 상한(긴 웹 페이지의 화면 밖 행 때문에 dump 가 느려지지 않게) */
    private int hiddenBudget = 400;

    TreeDumper(AccessibilityService service) {
        this.service = service;
    }

    /** 이 dump 에 내용이 아직 없는 WebView 가 있었고, 기다려 볼 만한가 */
    boolean webContentPending() {
        return emptyWebView && SystemClock.uptimeMillis() - webGaveUpAt >= WEB_CONTENT_BACKOFF_MS;
    }

    /**
     * 활성 창의 트리. Chromium 은 접근성 노드를 처음 물어본 뒤에야 만들기 시작해 첫 읽기의 WebView 는 비어 있다. 그대로 돌려주면
     * 화면이 빈 줄 아니, 내용이 올 때까지(상한 WEB_CONTENT_WAIT_MS) 다시 읽는다.
     */
    static JSONObject dumpWithWebContent(AccessibilityService service) throws JSONException {
        long deadline = SystemClock.uptimeMillis() + WEB_CONTENT_WAIT_MS;
        while (true) {
            TreeDumper dumper = new TreeDumper(service);
            JSONObject tree = dumper.dumpActiveWindow();
            if (!dumper.webContentPending()) return tree;
            if (SystemClock.uptimeMillis() >= deadline) {
                webGaveUpAt = SystemClock.uptimeMillis();
                return tree;
            }
            SystemClock.sleep(50L);
        }
    }

    JSONObject dumpActiveWindow() throws JSONException {
        AccessibilityNodeInfo root = service.getRootInActiveWindow();
        if (root == null) {
            // 활성 창이 없을 때(잠금 전환 중 등)도 계약을 지키는 빈 노드를 돌려준다.
            JSONObject empty = new JSONObject();
            empty.put("ref", "@e0");
            empty.put("role", "view");
            empty.put("name", "(활성 창 없음)");
            empty.put("rect", new JSONObject().put("x", 0).put("y", 0).put("width", 0).put("height", 0));
            return empty;
        }
        try {
            List<AccessibilityNodeInfo> panes = sideBySide(root);
            if (panes.size() < 2) return toNode(root, 0);
            JSONObject screen = new JSONObject();
            screen.put("ref", "@e" + (nextRef++));
            screen.put("role", "group");
            Rect all = new Rect();
            JSONArray children = new JSONArray();
            for (AccessibilityNodeInfo pane : panes) {
                all.union(boundsOf(pane));
                children.put(toNode(pane, 1));
                if (pane != root) recycle(pane);
            }
            screen.put("rect", rectJson(all));
            screen.put("children", children);
            return screen;
        } finally {
            recycle(root);
        }
    }

    /**
     * 펼친 폴더블·태블릿은 앱 하나가 창 두 개로 나란히 뜬다(activity embedding: 설정의 목록 | 상세). 활성 창만 읽으면 옆 화면이 통째로 빠진다.
     * 같은 앱의, 서로 겹치지 않는 앱 창만 왼쪽(위쪽)부터 모은다. 겹치는 창(대화상자 뒤 화면)과 다른 앱(분할 화면)은 넣지 않는다.
     */
    private List<AccessibilityNodeInfo> sideBySide(AccessibilityNodeInfo active) {
        List<AccessibilityNodeInfo> panes = new ArrayList<>();
        panes.add(active);
        CharSequence pkg = active.getPackageName();
        if (pkg == null) return panes;
        for (AccessibilityWindowInfo w : service.getWindows()) {
            if (w.getType() != AccessibilityWindowInfo.TYPE_APPLICATION || w.getId() == active.getWindowId()) continue;
            AccessibilityNodeInfo r = w.getRoot();
            if (r == null) continue;
            Rect b = boundsOf(r);
            boolean apart = r.getPackageName() != null && pkg.toString().contentEquals(r.getPackageName()) && !b.isEmpty();
            for (AccessibilityNodeInfo p : panes) apart = apart && !Rect.intersects(b, boundsOf(p));
            if (apart) panes.add(r); else recycle(r);
        }
        panes.sort((a, b) -> {
            Rect x = boundsOf(a), y = boundsOf(b);
            return x.left != y.left ? Integer.compare(x.left, y.left) : Integer.compare(x.top, y.top);
        });
        return panes;
    }

    private static Rect boundsOf(AccessibilityNodeInfo node) {
        Rect r = new Rect();
        node.getBoundsInScreen(r);
        return r;
    }

    private static JSONObject rectJson(Rect r) throws JSONException {
        return new JSONObject().put("x", r.left).put("y", r.top).put("width", Math.max(0, r.width())).put("height", Math.max(0, r.height()));
    }

    /** WebView 는 안드로이드 뷰와 그 안 Chromium 문서 뿌리가 같은 자리에 겹쳐 나온다. 둘이면 스크롤 대상이 애매해지므로 안쪽만 남긴다(바깥의 resource-id 는 toNode 가 옮긴다). */
    private static AccessibilityNodeInfo webDocumentOf(AccessibilityNodeInfo node) {
        if (node.getChildCount() != 1) return null;
        AccessibilityNodeInfo child = node.getChild(0);
        if (child != null && child.isVisibleToUser() && roleOf(child).equals("webview")) return child;
        if (child != null) recycle(child);
        return null;
    }

    private JSONObject toNode(AccessibilityNodeInfo node, int depth) throws JSONException {
        String role = roleOf(node);
        if (role.equals("webview")) {
            AccessibilityNodeInfo document = webDocumentOf(node);
            if (document != null) {
                try {
                    JSONObject merged = toNode(document, depth);
                    // 앱이 준 resource-id 는 바깥 뷰에만 있다: 버리면 그 testId 로 찾던 테스트가 깨지고, 화면에 이 id 뿐인 앱은 어느 앱인지도 모르게 된다
                    String viewId = node.getViewIdResourceName();
                    if (viewId != null && !viewId.isEmpty()) merged.put("testId", viewId);
                    return merged;
                } finally { recycle(document); }
            }
        }
        JSONObject o = new JSONObject();
        o.put("ref", "@e" + (nextRef++));
        o.put("role", role);

        CharSequence desc = node.getContentDescription();
        if (desc != null && desc.length() > 0) o.put("name", desc.toString());
        CharSequence text = node.getText();
        // 빈 입력 필드는 getText 가 힌트를 돌려준다(isShowingHintText). 힌트는 placeholder 로만 내보내고 내용으로 치지 않는다.
        boolean showingHint = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && node.isShowingHintText();
        if (text != null && text.length() > 0 && !showingHint) {
            // 입력 필드의 내용은 value, 그 외 보이는 글자는 text (e2e locator/expect 관례).
            // 비밀번호 필드의 내용은 에이전트에게 노출하지 않는다(REVIEW.md: secure 필드 redaction).
            String content = node.isPassword() ? "" : text.toString();
            o.put(role.equals("textbox") ? "value" : "text", content);
        }
        AccessibilityNodeInfo.RangeInfo range = node.getRangeInfo();
        if (range != null) o.put("value", String.valueOf(range.getCurrent()));
        if (role.equals("slider") && canSetProgress(node)) o.put("adjustable", true);
        String id = node.getViewIdResourceName();
        if (id != null && !id.isEmpty()) o.put("testId", id);
        CharSequence hint = node.getHintText();
        if (hint != null && hint.length() > 0) o.put("placeholder", hint.toString());

        o.put("rect", rectJson(boundsOf(node)));

        JSONObject states = new JSONObject();
        if (node.isFocused()) states.put("focused", true);
        if (node.isSelected()) states.put("selected", true);
        if (node.isCheckable() && node.isChecked()) states.put("checked", true);
        if (!node.isEnabled()) states.put("disabled", true);
        if (node.isPassword()) states.put("secure", true);
        if (states.length() > 0) o.put("states", states);

        if (depth < MAX_DEPTH) {
            JSONArray children = new JSONArray();
            if (role.equals("webview")) webDepth++;
            int count = node.getChildCount();
            for (int i = 0; i < count; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child == null) continue;
                try {
                    if (child.isVisibleToUser()) children.put(toNode(child, depth + 1));
                    else addVisibleInside(child, node, children, depth + 1);
                } finally {
                    recycle(child);
                }
            }
            if (role.equals("webview")) webDepth--;
            if (children.length() > 0) o.put("children", children);
            else if (role.equals("webview")) emptyWebView = true;
        }
        return o;
    }

    /**
     * 보이지 않는다고 표시된 노드 안에서 보이는 자식만 부모에 붙인다. 보통의 숨은 뷰는 자식도 숨음이라 붙는 것이 없다.
     * - Compose 는 AndroidView(WebView·지도 등)를 감싼 노드를 접근성 서비스가 켜져 있으면 일부러 보이지 않음으로 표시한다. 그대로 버리면 화면 전체가
     *   WebView 인 앱의 트리가 빈다(실기 SM-F936N). 바로 아래만, 화면 밖 페이지까지 읽지 않게 부모와 겹치는 것만 본다.
     * - 웹에서는 높이 0 인 틀 여러 겹 안에 내용이 떠 있기도 하다(같은 앱의 사용설명서). 화면 밖 행도 크기 0 이라 읽는 수에 상한(hiddenBudget)을 둔다.
     */
    private void addVisibleInside(AccessibilityNodeInfo hidden, AccessibilityNodeInfo parent, JSONArray out, int depth) throws JSONException {
        Rect b = boundsOf(hidden);
        if (b.isEmpty() ? webDepth == 0 : !Rect.intersects(b, boundsOf(parent))) return;
        if (depth >= MAX_DEPTH) return;
        int count = hidden.getChildCount();
        for (int i = 0; i < count && hiddenBudget > 0; i++) {
            hiddenBudget--;
            AccessibilityNodeInfo child = hidden.getChild(i);
            if (child == null) continue;
            try {
                if (child.isVisibleToUser()) out.put(toNode(child, depth));
                else if (webDepth > 0 && boundsOf(child).isEmpty()) addVisibleInside(child, hidden, out, depth + 1);
            } finally {
                recycle(child);
            }
        }
    }

    /** 진행 표시(ProgressBar)와 사람이 움직이는 막대(SeekBar)는 둘 다 slider 다. 움직일 수 있는 것만 값을 바꾸는 액션을 내놓는다(Compose 도 같다) */
    private static boolean canSetProgress(AccessibilityNodeInfo node) {
        return node.getActionList().contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_PROGRESS);
    }

    /** className → 러너의 locator 가 쓰는 역할 이름. 모르는 클래스는 상호작용 여부로 button/group 을 고른다. */
    private static String roleOf(AccessibilityNodeInfo node) {
        CharSequence cs = node.getClassName();
        String cls = cs == null ? "" : cs.toString();
        String simple = cls.substring(cls.lastIndexOf('.') + 1);
        if (simple.contains("EditText") || simple.contains("AutoCompleteTextView")) return "textbox";
        if (simple.contains("CheckBox")) return "checkbox";
        if (simple.contains("Switch") || simple.contains("ToggleButton")) return "switch";
        if (simple.contains("RadioButton")) return "radio";
        if (simple.contains("Button")) return "button";
        if (simple.contains("ImageView")) return node.isClickable() ? "button" : "image";
        if (simple.contains("TextView")) return node.isClickable() ? "button" : "text";
        if (simple.contains("RecyclerView") || simple.contains("ListView") || simple.contains("GridView")) return "list";
        if (simple.contains("ScrollView") || simple.contains("ViewPager")) return "scrollable";
        if (simple.contains("WebView")) return "webview";
        if (simple.contains("SeekBar") || simple.contains("ProgressBar")) return "slider";
        if (simple.contains("Spinner")) return "combobox";
        if (simple.contains("TabLayout") || simple.endsWith("TabView") || simple.endsWith("Tab")) return "tab";
        // Compose 의 스크롤 영역은 클래스가 그냥 View 다. 이것을 놓치면 밀 곳을 몰라 화면 전체나 작은 묶음을 민다(실기 SM-F936N)
        if (node.isScrollable()) return "scrollable";
        if (node.isClickable()) return "button";
        return node.getChildCount() > 0 ? "group" : "view";
    }

    @SuppressWarnings("deprecation")
    private static void recycle(AccessibilityNodeInfo node) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) node.recycle();
    }
}
