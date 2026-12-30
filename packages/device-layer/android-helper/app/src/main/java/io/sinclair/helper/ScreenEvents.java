package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;

/**
 * 화면이 바뀌었다는 접근성 이벤트를 센다. 내용은 보지 않는다.
 * 평소에는 이벤트를 100ms 씩 모아 받고(서비스 설정 그대로), /act 를 쓰는 동안만 모으지 않고 받는다: 모으면 그만큼 늦게 안다.
 */
final class ScreenEvents {
    private static final int EVERYDAY = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED;
    private static final int WATCHING = EVERYDAY | AccessibilityEvent.TYPE_WINDOWS_CHANGED | AccessibilityEvent.TYPE_VIEW_SCROLLED;
    private static final long EVERYDAY_TIMEOUT_MS = 100L;
    /** /act 가 이만큼 없으면 평소로 돌아간다 */
    private static final long WATCH_FOR_MS = 15_000L;
    /** 상태 표시줄의 시계·알림은 앱의 화면이 아니다 */
    private static final String SYSTEM_UI = "com.android.systemui";

    private static final Object LOCK = new Object();
    private static long count = 0;
    private static long lastAt = 0;
    private static long usedAt = 0;
    private static boolean watching = false;

    private ScreenEvents() {}

    static void on(AccessibilityService service, AccessibilityEvent event) {
        synchronized (LOCK) {
            if (!watching) return;
            CharSequence from = event.getPackageName();
            if (from == null || !SYSTEM_UI.contentEquals(from)) {
                count++;
                lastAt = SystemClock.uptimeMillis();
                LOCK.notifyAll();
            }
            if (SystemClock.uptimeMillis() - usedAt < WATCH_FOR_MS) return;
            watching = false;
        }
        configure(service, EVERYDAY, EVERYDAY_TIMEOUT_MS);
    }

    static void use(AccessibilityService service) {
        synchronized (LOCK) {
            usedAt = SystemClock.uptimeMillis();
            if (watching) return;
            watching = true;
        }
        configure(service, WATCHING, 0L);
    }

    /** 서비스가 새로 붙으면 설정도 처음으로 돌아가 있다 */
    static void reset() {
        synchronized (LOCK) { watching = false; }
    }

    private static void configure(AccessibilityService service, int types, long timeoutMs) {
        AccessibilityServiceInfo info = service.getServiceInfo();
        if (info == null) return;
        info.eventTypes = types;
        info.notificationTimeout = timeoutMs;
        service.setServiceInfo(info);
    }

    static long count() { synchronized (LOCK) { return count; } }
    static long lastAt() { synchronized (LOCK) { return lastAt; } }

    static void await(long ms) throws InterruptedException {
        if (ms <= 0) return;
        synchronized (LOCK) {
            long until = SystemClock.uptimeMillis() + ms, from = count;
            for (long left = ms; left > 0 && count == from; left = until - SystemClock.uptimeMillis()) LOCK.wait(left);
        }
    }
}
