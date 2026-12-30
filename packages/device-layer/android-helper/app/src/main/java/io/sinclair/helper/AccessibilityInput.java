package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Build;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 접근성 API 로 입력을 넣는다(ADR 0003: 1차 경로). 탭·롱프레스·스와이프는 dispatchGesture, 텍스트는 포커스된 입력 필드에
 * ACTION_SET_TEXT 로 덧붙인다(IME 없이 한글·이모지 가능). 거부(취소·포커스 없음)는 호스트가 adb shell input 으로 대체한다.
 */
final class AccessibilityInput {
    /** 결과. ok 가 false 면 detail 에 이유. */
    static final class Outcome {
        final boolean ok;
        final String via;
        final String detail;
        /** 다른 앱의 떠 있는 창이 덮음: 호스트가 shell 로 다시 누르면 안 된다(같은 창이 받는다). */
        final boolean covered;
        private Outcome(boolean ok, String via, String detail) { this(ok, via, detail, false); }
        private Outcome(boolean ok, String via, String detail, boolean covered) { this.ok = ok; this.via = via; this.detail = detail; this.covered = covered; }
        static Outcome done(String via) { return new Outcome(true, via, null); }
        static Outcome covered(String detail) { return new Outcome(false, null, detail, true); }
        static Outcome refused(String detail) { return new Outcome(false, null, detail); }
    }

    /** 탭 한 번의 접촉 시간. 너무 짧으면 일부 앱이 클릭으로 인식하지 않는다. */
    private static final long TAP_DURATION_MS = 60L;
    /** 제스처 완료 콜백을 기다리는 여유. 제스처 자체 시간에 더한다. */
    private static final long GESTURE_GRACE_MS = 2_000L;

    private AccessibilityInput() {}

    /**
     * 덮개로 세지 않는 앱. Samsung 의 가장자리 패널 손잡이(launcher·cocktailbar 의 창)는 터치를 받는 영역으로 나오지만 탭은 아래 앱에 닿는다(실기 SM-F936N).
     */
    private static final Set<String> PASSES_TOUCH = new HashSet<>(Arrays.asList(
            "com.android.systemui", "com.sec.android.app.launcher", "com.samsung.android.app.cocktailbarservice"));

    /**
     * 활성 창보다 위에 있는 다른 앱의 창이 이 점의 터치를 받는지(음성 입력 버블이 탭을 받아 마이크가 켜진 적이 있다, 실기). 받으면 이유, 아니면 null.
     * 안드로이드는 터치를 받지 않는 창을 목록에서 빼고, 영역(region)은 실제로 터치를 받는 곳이다. 시스템 UI·키보드·내용을 알 수 없는 창은 보지 않는다.
     */
    private static String coverAt(AccessibilityService service, int x, int y) {
        AccessibilityNodeInfo active = service.getRootInActiveWindow();
        if (active == null || active.getPackageName() == null) return null;
        String app = active.getPackageName().toString();
        List<AccessibilityWindowInfo> windows = service.getWindows();
        int layer = Integer.MAX_VALUE;
        for (AccessibilityWindowInfo w : windows) if (w.getId() == active.getWindowId()) layer = w.getLayer();
        for (AccessibilityWindowInfo w : windows) {
            if (w.getLayer() <= layer || w.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD || !receives(w, x, y)) continue;
            AccessibilityNodeInfo root = w.getRoot();
            if (root == null || root.getPackageName() == null) continue;
            String owner = root.getPackageName().toString();
            if (owner.equals(app) || PASSES_TOUCH.contains(owner) || owner.equals(service.getPackageName())) continue;
            return "다른 앱(" + owner + ")의 떠 있는 창이 덮고 있음";
        }
        return null;
    }

    private static boolean receives(AccessibilityWindowInfo w, int x, int y) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Region region = new Region();
            w.getRegionInScreen(region);
            return region.contains(x, y);
        }
        Rect bounds = new Rect();
        w.getBoundsInScreen(bounds);
        return bounds.contains(x, y);
    }

    static Outcome tap(AccessibilityService service, float x, float y) throws InterruptedException {
        String cover = coverAt(service, Math.round(x), Math.round(y));
        if (cover != null) return Outcome.covered(cover);
        Path p = new Path();
        p.moveTo(x, y);
        return dispatch(service, p, TAP_DURATION_MS);
    }

    /** 뒤로. 키를 넣는 것(adb shell input keyevent)보다 빠르다 */
    static Outcome back(AccessibilityService service) {
        return service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK) ? Outcome.done("global") : Outcome.refused("performGlobalAction(BACK) 이 거부됨");
    }

    static Outcome longPress(AccessibilityService service, float x, float y, long durationMs) throws InterruptedException {
        String cover = coverAt(service, Math.round(x), Math.round(y));
        if (cover != null) return Outcome.covered(cover);
        Path p = new Path();
        p.moveTo(x, y);
        return dispatch(service, p, Math.max(durationMs, TAP_DURATION_MS));
    }

    /** holdMs 가 있으면 끝점에서 그만큼 멈췄다가 뗀다: 떼는 순간의 속도가 0 이라 목록이 관성으로 더 가지 않는다. */
    static Outcome swipe(AccessibilityService service, float fromX, float fromY, float toX, float toY, long durationMs, long holdMs) throws InterruptedException {
        Path p = new Path();
        p.moveTo(fromX, fromY);
        p.lineTo(toX, toY);
        long ms = Math.max(durationMs, TAP_DURATION_MS);
        if (holdMs <= 0) return dispatch(service, p, ms);
        GestureDescription.StrokeDescription drag = new GestureDescription.StrokeDescription(p, 0L, ms, true);
        Outcome moved = dispatch(service, drag, ms);
        if (!moved.ok) return moved;
        Path stay = new Path();
        stay.moveTo(toX, toY);
        // 이미 민 뒤다: 멈추기가 거부돼도 실패로 알리지 않는다(호스트가 shell 로 한 번 더 밀면 두 번 움직인다)
        dispatch(service, drag.continueStroke(stay, 0L, holdMs, false), holdMs);
        return moved;
    }

    private static Outcome dispatch(AccessibilityService service, Path path, long durationMs) throws InterruptedException {
        return dispatch(service, new GestureDescription.StrokeDescription(path, 0L, durationMs), durationMs);
    }

    private static Outcome dispatch(AccessibilityService service, GestureDescription.StrokeDescription stroke, long durationMs) throws InterruptedException {
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        CountDownLatch done = new CountDownLatch(1);
        AtomicBoolean completed = new AtomicBoolean(false);
        boolean accepted = service.dispatchGesture(gesture, new AccessibilityService.GestureResultCallback() {
            @Override public void onCompleted(GestureDescription g) { completed.set(true); done.countDown(); }
            @Override public void onCancelled(GestureDescription g) { done.countDown(); }
        }, null);
        if (!accepted) return Outcome.refused("dispatchGesture 가 제스처를 받지 않음(서비스에 canPerformGestures 가 없거나 다른 제스처 진행 중)");
        if (!done.await(durationMs + GESTURE_GRACE_MS, TimeUnit.MILLISECONDS)) return Outcome.refused("제스처 완료 콜백 시간 초과");
        return completed.get() ? Outcome.done("gesture") : Outcome.refused("제스처가 취소됨(dispatchGesture cancelled: 다른 접근성 서비스나 사용자 터치가 가로챔)");
    }

    /**
     * 포커스된 편집 가능 노드의 내용 뒤에 text 를 덧붙인다(타이핑 의미). 비밀번호 필드는 내용을 읽을 수 없으므로(redaction)
     * 덧붙이지 못하고 text 로 바꾼다. API 33 미만의 AccessibilityNodeInfo.recycle 은 호출하지 않는다: 호출당 노드 수가 적고 GC 가 회수한다.
     */
    static Outcome type(AccessibilityService service, String text) {
        AccessibilityNodeInfo root = service.getRootInActiveWindow();
        if (root == null) return Outcome.refused("활성 창 없음");
        AccessibilityNodeInfo target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (target == null || !target.isEditable()) target = findFocusedEditable(root);
        if (target == null) return Outcome.refused("포커스된 입력 필드가 없음");
        // 빈 필드의 getText 는 힌트다(isShowingHintText): 힌트에 덧붙이면 "검색wifi" 가 된다(실기기에서 관찰).
        boolean showingHint = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && target.isShowingHintText();
        CharSequence existing = (target.isPassword() || showingHint) ? "" : target.getText();
        String merged = (existing == null ? "" : existing.toString()) + text;
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, merged);
        boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        return ok ? Outcome.done("set_text") : Outcome.refused("ACTION_SET_TEXT 거부됨(편집 불가 노드이거나 앱이 거부)");
    }

    private static AccessibilityNodeInfo findFocusedEditable(AccessibilityNodeInfo node) {
        if (node.isEditable() && node.isFocused()) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c == null) continue;
            AccessibilityNodeInfo found = findFocusedEditable(c);
            if (found != null) return found;
        }
        return null;
    }
}
