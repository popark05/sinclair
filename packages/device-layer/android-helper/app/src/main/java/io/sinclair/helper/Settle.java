package io.sinclair.helper;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 조작 뒤 화면이 잠잠해질 때까지 기다리는 규칙(specs/0011). 기기와 떼어 두어 기기 없이 확인한다(check/, README "기다림 규칙 확인").
 *
 * 화면이 바뀌면 접근성 이벤트가 온다. 이벤트가 멎으면 그때 한 번 읽고 끝낸다. 이벤트가 멎지 않는 화면(영상·회전 표시)은 예전 규칙대로
 * 뼈대가 두 번 같을 때 끝낸다. 이벤트를 보내지 않는 화면도 있어 가끔은 이벤트 없이도 읽는다.
 */
final class Settle {
    interface Screen {
        long now();
        /** 마지막 화면 이벤트의 시각과 지금까지의 수 */
        long lastEventAt();
        long events();
        JSONObject dump() throws Exception;
        /** 새 이벤트가 오거나 ms 가 지날 때까지 */
        void await(long ms) throws InterruptedException;
    }

    static final class Result {
        JSONObject tree;
        /** 뼈대(역할·이름·id)나 글자·상태가 조작 전과 달라졌는가 */
        boolean changed;
        /** 조작 뒤 첫 이벤트(없으면 처음 달라진 것을 본 때)까지 ms. 달라지지 않았으면 -1 */
        long changedAfterMs = -1;
        /** 이벤트가 멎어서 끝났는가(아니면 뼈대가 두 번 같아서, 또는 상한) */
        boolean quiet;
    }

    /** 이벤트가 멎지 않을 때 다시 읽는 간격. 호스트가 읽던 간격과 같다 */
    static final long BUSY_POLL_MS = 100L;
    /** 이벤트가 이만큼 이어지면 멎지 않는 화면으로 보고 뼈대만 견준다. 화면 전환(보통 300ms)보다 길게 */
    static final long BUSY_AFTER_MS = 600L;
    /** 이벤트가 없을 때 다시 읽는 간격: 이벤트를 보내지 않는 화면(직접 그리는 앱)을 놓치지 않게 */
    static final long SILENT_POLL_MS = 250L;
    /** 글자·상태만 달라진 것은 눌린 표시·초점일 수 있다. 전환은 탭 뒤 100~300ms 에 나타나므로 그보다 오래 멎어야 끝으로 본다 */
    static final long MINOR_QUIET_MS = 400L;

    /** 조작하기 직전의 이벤트: 조작이 끝나기 전에 온 이벤트를 놓치지 않게 먼저 적어 둔다 */
    static final class Before {
        final long events;
        final boolean busy;
        Before(Screen s, long quietMs) { events = s.events(); busy = s.now() - s.lastEventAt() < quietMs; }
    }

    private Settle() {}

    /** 조작한 뒤에 부른다. changeMs: 달라지기를 기다리는 상한, quietMs: 이만큼 이벤트가 없으면 잠잠한 것, totalMs: 전체 상한 */
    static Result run(Screen s, Before then, JSONObject before, long changeMs, long quietMs, long totalMs) throws Exception {
        final long start = s.now();
        final String was = full(before);
        String bones = bones(before), minor = was;
        boolean major = false, small = false;
        Result r = new Result();
        final long none = then.events;
        // 조작하기 전부터 움직이던 화면이면 멎기를 기다리지 않는다
        long busyFrom = then.busy ? start : Long.MAX_VALUE;
        long firstAt = -1, seen = none, sampledAt = start, majorAt = start;
        while (true) {
            // 다음에 읽을 때까지: 새 이벤트가 있으면 멎을 때까지(멎지 않는 화면은 BUSY_POLL_MS 마다), 없으면 이벤트가 오거나 SILENT_POLL_MS
            while (true) {
                long now = s.now();
                boolean fresh = s.events() != seen;
                if (fresh && firstAt < 0) firstAt = s.lastEventAt();
                if (fresh && busyFrom == Long.MAX_VALUE) busyFrom = s.lastEventAt() + BUSY_AFTER_MS;
                long due = fresh ? Math.min(s.lastEventAt() + quietMs, Math.max(busyFrom, sampledAt + BUSY_POLL_MS)) : sampledAt + SILENT_POLL_MS;
                due = Math.min(due, start + totalMs);
                if (!fresh && !major && !small) due = Math.min(due, start + Math.max(changeMs, quietMs));
                if (!fresh && (major || small)) due = Math.min(due, lastMove(s, none, start, majorAt) + (major ? quietMs : Math.max(quietMs, MINOR_QUIET_MS)));
                if (due <= now) break;
                s.await(due - now);
            }
            seen = s.events();
            sampledAt = s.now();
            JSONObject tree = s.dump();
            long now = s.now();
            r.tree = tree;
            String nextBones = bones(tree), next = full(tree);
            boolean same = nextBones.equals(bones);
            if (!same) { major = true; majorAt = sampledAt; }
            if (!next.equals(was)) small = true;
            if ((major || small) && r.changedAfterMs < 0) r.changedAfterMs = Math.max(0, (firstAt >= 0 ? firstAt : now) - start);
            boolean still = next.equals(minor);
            bones = nextBones;
            minor = next;
            r.changed = major || small;
            long idle = sampledAt - lastMove(s, none, start, majorAt);
            // 읽는 사이 이벤트가 왔으면 반만 바뀐 화면일 수 있다
            boolean calm = s.events() == seen && idle >= quietMs;
            if (calm && busyFrom != start) busyFrom = Long.MAX_VALUE;
            if (calm && (major || (now - start >= changeMs) || (small && idle >= MINOR_QUIET_MS))) { r.quiet = true; return r; }
            if (major && same && now - start >= quietMs && (now >= busyFrom || s.events() == none)) return r;
            if (!major && now - start >= changeMs && still) return r;
            if (now - start >= totalMs) return r;
        }
    }

    /** 화면이 마지막으로 움직인 때. 이벤트를 하나도 보내지 않는 화면은 뼈대가 달라진 것을 본 때로 본다 */
    private static long lastMove(Screen s, long none, long start, long majorAt) {
        return s.events() == none ? majorAt : Math.max(s.lastEventAt(), start);
    }

    /** engine-mobile 의 screenSignature 와 같은 것: 글자·자리는 넣지 않는다(재생 시간·광고 카운트다운) */
    static String bones(JSONObject tree) {
        StringBuilder b = new StringBuilder();
        walk(tree, b, false);
        return b.toString();
    }

    /** 글자·값·상태까지 */
    static String full(JSONObject tree) {
        StringBuilder b = new StringBuilder();
        walk(tree, b, true);
        return b.toString();
    }

    private static void walk(JSONObject n, StringBuilder b, boolean all) {
        b.append(n.optString("role")).append('|').append(n.optString("name")).append('|').append(n.optString("testId"));
        if (all) b.append('|').append(n.optString("text")).append('|').append(n.optString("value")).append('|').append(n.has("states") ? n.opt("states").toString() : "");
        b.append('\n');
        JSONArray c = n.optJSONArray("children");
        if (c != null) for (int i = 0; i < c.length(); i++) walk(c.optJSONObject(i), b, all);
    }
}
