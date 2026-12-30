package io.sinclair.helper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Settle 의 규칙을 가짜 시계로 본다. 실행 방법은 README "기다림 규칙 확인" */
public final class SettleCheck {
    /** 예정된 화면 변화: at 에 tree 로 바뀌고 이벤트가 온다(silent 면 이벤트 없음) */
    static final class Fake implements Settle.Screen {
        long now = 1_000, dumpMs = 20;
        int dumps = 0;
        final List<Object[]> plan = new ArrayList<>();
        JSONObject shown;
        Fake(JSONObject first) { shown = first; }
        Fake at(long ms, JSONObject tree, boolean event) { plan.add(new Object[] { 1_000 + ms, tree, event }); return this; }
        Fake noise(long from, long to, long every) { for (long t = from; t < to; t += every) at(t, null, true); return this; }
        private JSONObject treeNow() { JSONObject t = shown; long best = -1; for (Object[] p : plan) if (p[1] != null && (long) p[0] <= now && (long) p[0] >= best) { best = (long) p[0]; t = (JSONObject) p[1]; } return t; }
        @Override public long now() { return now; }
        @Override public long lastEventAt() { long at = 0; for (Object[] p : plan) if ((boolean) p[2] && (long) p[0] <= now) at = Math.max(at, (long) p[0]); return at; }
        @Override public long events() { long n = 0; for (Object[] p : plan) if ((boolean) p[2] && (long) p[0] <= now) n++; return n; }
        @Override public JSONObject dump() { dumps++; JSONObject t = treeNow(); now += dumpMs; return t; }
        @Override public void await(long ms) { long until = now + ms; for (Object[] p : plan) if ((boolean) p[2] && (long) p[0] > now) until = Math.min(until, (long) p[0]); now = until; }
    }

    static JSONObject screen(String title, String... buttons) throws Exception {
        JSONArray c = new JSONArray().put(new JSONObject().put("role", "text").put("name", title));
        for (String b : buttons) c.put(new JSONObject().put("role", "button").put("name", b));
        return new JSONObject().put("role", "group").put("children", c);
    }
    static JSONObject words(String text) throws Exception {
        return new JSONObject().put("role", "group").put("children", new JSONArray().put(new JSONObject().put("role", "text").put("testId", "clock").put("text", text)));
    }

    private static int failed = 0;
    static void check(String what, Fake f, Settle.Result r, JSONObject tree, boolean changed, long from, long to) {
        long took = f.now - 1_000;
        boolean ok = r.tree == tree && r.changed == changed && took >= from && took <= to;
        if (!ok) failed++;
        System.out.println((ok ? "통과 " : "실패 ") + what + " — " + took + "ms, 읽기 " + f.dumps + "번" + (ok ? "" : " (기대 " + from + "~" + to + "ms, changed=" + changed + ", 받은 " + r.changed + " " + r.tree + ")"));
    }
    static Settle.Result run(Fake f) throws Exception { return Settle.run(f, new Settle.Before(f, 150), f.shown, 1_000, 150, 2_000); }

    public static void main(String[] args) throws Exception {
        JSONObject a = screen("홈", "설정"), b = screen("설정", "뒤로"), mid = screen("홈", "설정", "뒤로");

        Fake f = new Fake(a).at(200, b, true);
        check("바뀐 화면은 이벤트가 멎으면 바로 끝난다", f, run(f), b, true, 350, 420);

        f = new Fake(a);
        check("아무 일 없으면 상한까지 기다린다", f, run(f), a, false, 1_000, 1_060);

        f = new Fake(a).at(180, mid, true).at(280, mid, true).at(380, mid, true).at(480, b, true);
        check("전환 중간의 화면(100ms 간격 이벤트)을 끝으로 보지 않는다", f, run(f), b, true, 630, 720);

        f = new Fake(a).noise(-500, 5_000, 30).at(200, b, true);
        check("조작 전부터 움직이던 화면은 뼈대가 두 번 같으면 끝난다", f, run(f), b, true, 300, 450);

        f = new Fake(a).at(200, b, true).noise(230, 5_000, 30);
        check("바뀐 뒤 멎지 않는 화면(영상)도 1초 안에 끝난다", f, run(f), b, true, 800, 1_000);

        f = new Fake(a).at(400, b, false);
        check("이벤트를 보내지 않는 화면도 바뀐 것을 본다", f, run(f), b, true, 500, 900);

        JSONObject w1 = words("1"), w2 = words("2");
        f = new Fake(w1).at(50, w2, true).at(300, b, true);
        check("글자만 먼저 바뀐 뒤 늦게 오는 전환을 기다린다", f, run(f), b, true, 450, 560);

        f = new Fake(w1).at(50, w2, true);
        check("글자만 바뀌는 조작은 1초를 다 기다리지 않는다", f, run(f), w2, true, 450, 560);

        f = new Fake(a).noise(0, 5_000, 30);
        check("움직이는 화면에서 아무 일 없는 조작도 상한에서 끝난다", f, run(f), a, false, 1_000, 1_200);

        f = new Fake(a).at(10, null, true);
        check("기다리기(wait): 이미 잠잠하면 곧 끝난다", f, Settle.run(f, new Settle.Before(f, 250), a, 0, 250, 2_000), a, false, 250, 330);

        f = new Fake(a).at(20, b, true);
        Settle.Before then = new Settle.Before(f, 150);
        f.now += 40;
        check("조작이 끝나기 전에 온 이벤트도 센다", f, Settle.run(f, then, a, 1_000, 150, 2_000), b, true, 180, 240);

        if (failed > 0) { System.out.println(failed + "개 실패"); System.exit(1); }
    }
}
