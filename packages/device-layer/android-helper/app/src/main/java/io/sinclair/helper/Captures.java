package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Bitmap;

import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** 잡은 화면을 뒤에서 PNG 로 만들어 두었다가 준다. 받아 가지 않은 것은 몇 장만 남긴다(펼친 폴더블 한 장이 약 16MB) */
final class Captures {
    private static final int KEEP = 3;
    private static final long ENCODE_TIMEOUT_MS = 10_000L;

    static final class Taken {
        /** 0 이면 그림 없음 */
        final int id;
        final JSONObject tree;
        Taken(int id, JSONObject tree) { this.id = id; this.tree = tree; }
    }

    private static final ExecutorService ENCODER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "SinclairHelperPng");
        t.setDaemon(true);
        return t;
    });
    private static final Map<Integer, Future<String>> made = new LinkedHashMap<>();
    private static int next = 1;

    private Captures() {}

    static Taken take(AccessibilityService service, Callable<JSONObject> dumpTree) throws Exception {
        ScreenCapture.Grab g = ScreenCapture.grab(service, dumpTree);
        if (g.bitmap == null) return new Taken(0, g.tree);
        Bitmap bitmap = g.bitmap;
        synchronized (made) {
            int id = next++;
            made.put(id, ENCODER.submit(() -> ScreenCapture.png(bitmap)));
            while (made.size() > KEEP) made.remove(made.keySet().iterator().next());
            return new Taken(id, g.tree);
        }
    }

    /** 한 번만 준다. 모르는 번호(밀려난 것)면 null */
    static String give(int id) throws Exception {
        Future<String> f;
        synchronized (made) { f = made.remove(id); }
        return f == null ? null : f.get(ENCODE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
    }
}
