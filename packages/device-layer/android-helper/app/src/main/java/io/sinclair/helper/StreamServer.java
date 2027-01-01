package io.sinclair.helper;

import android.graphics.Rect;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Build;
import android.os.IBinder;
import android.view.Surface;

import org.json.JSONObject;

import java.io.DataOutputStream;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * 실시간 화면 서버(live-stream 01): 호스트가 adb shell 로 띄운다 —
 *   CLASSPATH=<헬퍼 APK> app_process / io.sinclair.helper.StreamServer <소켓 이름> <최대 변 px> <비트레이트 bps>
 * shell 권한에서 물리 화면(디스플레이 0)을 미러링하는 가상 디스플레이를 만들고, 하드웨어 H.264 인코더로 인코딩해
 * abstract LocalServerSocket 의 한 연결로 보낸다. 형식은 protocol stream-frames 와 같다: [종류 u8][플래그 u8][길이 u32 BE][본문].
 * 종류 1 = 설정 JSON(codec·영상 폭·높이·기기 폭·높이), 2 = H.264 Annex B(플래그 1 = 키프레임 — SPS/PPS 를 앞에 붙인다).
 * 화면 크기가 바뀌면(회전) 인코더를 다시 만들고 설정을 다시 보낸다. 연결이 끊기면(쓰기 실패) 정리하고 끝난다.
 * 숨은 API 는 모두 리플렉션(공개 SDK 로 빌드). 접근성 서비스·UiAutomation 과 무관하다.
 */
public final class StreamServer {
    private static final int KIND_CONFIG = 1, KIND_H264 = 2;
    /** 첫 연결을 기다리는 상한 — 호스트가 못 붙으면 남지 않고 끝난다 */
    private static final int ACCEPT_TIMEOUT_MS = 10_000;
    /** 화면 크기(회전) 확인 간격 */
    private static final long WATCH_MS = 500;

    private StreamServer() {}

    public static void main(String[] args) throws Exception {
        if (args.length < 3) { System.err.println("사용: StreamServer <소켓> <최대 변> <비트레이트>"); System.exit(2); }
        String socketName = args[0];
        int maxSize = Integer.parseInt(args[1]);
        int bitRate = Integer.parseInt(args[2]);
        LocalServerSocket server = new LocalServerSocket(socketName);
        // accept 에 기한이 없으므로 시한 스레드가 끝낸다
        Thread watchdog = new Thread(() -> { try { Thread.sleep(ACCEPT_TIMEOUT_MS); System.err.println("연결 없음 — 끝냄"); System.exit(3); } catch (InterruptedException ignored) { } });
        watchdog.setDaemon(true);
        watchdog.start();
        LocalSocket client = server.accept();
        watchdog.interrupt();
        server.close();
        DataOutputStream out = new DataOutputStream(client.getOutputStream());
        System.out.println("연결됨");
        try {
            while (true) {
                int[] size = displaySize();
                if (!streamUntilResize(out, size, maxSize, bitRate)) break;
            }
        } catch (IOException e) {
            System.out.println("연결 끊김: " + e.getMessage());
        } finally {
            try { client.close(); } catch (IOException ignored) { }
        }
        System.exit(0);
    }

    /** 한 크기로 스트림. 크기가 바뀌면 true(다시 시작), 연결이 끊기면 IOException */
    private static boolean streamUntilResize(DataOutputStream out, int[] device, int maxSize, int bitRate) throws Exception {
        int[] video = scaled(device[0], device[1], maxSize);
        JSONObject config = new JSONObject().put("codec", "h264").put("width", video[0]).put("height", video[1]).put("deviceWidth", device[0]).put("deviceHeight", device[1]);
        writeFrame(out, KIND_CONFIG, 0, config.toString().getBytes(StandardCharsets.UTF_8));

        MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, video[0], video[1]);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitRate);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 60);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
        // 화면이 멈춘 뒤에도 마지막 프레임을 더 낸다(새로 붙은 디코더·패널이 빈 화면을 오래 보지 않게). Android 는 10번까지만 되풀이하고 그 뒤로는 조용하다 —
        // 조용하다고 끊긴 것으로 보지 않는 일은 호스트(android-backend.ts openStream)가 한다
        format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 200_000L);
        MediaCodec codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        Surface surface = codec.createInputSurface();
        Object display = createMirror(surface, device, video);
        codec.start();
        final boolean[] resized = { false };
        Thread watcher = new Thread(() -> {
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    Thread.sleep(WATCH_MS);
                    int[] now = displaySize();
                    if (now[0] != device[0] || now[1] != device[1]) { resized[0] = true; codec.signalEndOfInputStream(); return; }
                }
            } catch (Exception ignored) { }
        });
        watcher.setDaemon(true);
        watcher.start();
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        byte[] spsPps = new byte[0];
        try {
            while (true) {
                int index = codec.dequeueOutputBuffer(info, 1_000_000L);
                if (index < 0) continue;
                boolean eos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                if (info.size > 0) {
                    ByteBuffer buf = codec.getOutputBuffer(index);
                    byte[] data = new byte[info.size];
                    buf.position(info.offset);
                    buf.get(data, 0, info.size);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        spsPps = data; // 키프레임 앞에 붙인다(디코더가 아무 키프레임에서나 시작할 수 있게)
                    } else {
                        boolean key = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
                        if (key && spsPps.length > 0) {
                            byte[] joined = new byte[spsPps.length + data.length];
                            System.arraycopy(spsPps, 0, joined, 0, spsPps.length);
                            System.arraycopy(data, 0, joined, spsPps.length, data.length);
                            data = joined;
                        }
                        writeFrame(out, KIND_H264, key ? 1 : 0, data);
                    }
                }
                codec.releaseOutputBuffer(index, false);
                if (eos) return resized[0];
            }
        } finally {
            watcher.interrupt();
            try { codec.stop(); } catch (Exception ignored) { }
            codec.release();
            surface.release();
            releaseMirror(display);
        }
    }

    private static void writeFrame(DataOutputStream out, int kind, int flags, byte[] body) throws IOException {
        out.writeByte(kind);
        out.writeByte(flags);
        out.writeInt(body.length); // big-endian
        out.write(body);
        out.flush();
    }

    /** 긴 변을 maxSize 로 줄이고(넘을 때만) 양 변을 8의 배수로(인코더 정렬) */
    static int[] scaled(int w, int h, int maxSize) {
        double k = Math.max(w, h) > maxSize ? (double) maxSize / Math.max(w, h) : 1.0;
        return new int[] { Math.max(8, ((int) Math.round(w * k)) & ~7), Math.max(8, ((int) Math.round(h * k)) & ~7) };
    }

    /** 디스플레이 0 의 논리 크기(회전 반영) — DisplayManagerGlobal.getDisplayInfo(0) */
    private static int[] displaySize() throws Exception {
        Object info = displayInfo();
        int w = info.getClass().getField("logicalWidth").getInt(info);
        int h = info.getClass().getField("logicalHeight").getInt(info);
        return new int[] { w, h };
    }

    private static Object displayInfo() throws Exception {
        Class<?> dmg = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object global = dmg.getMethod("getInstance").invoke(null);
        return dmg.getMethod("getDisplayInfo", int.class).invoke(global, 0);
    }

    /** 물리 화면을 surface 로 미러링하는 디스플레이. Android 14+ 는 DisplayManager 의 숨은 미러 API, 아니면 SurfaceControl */
    private static Object createMirror(Surface surface, int[] device, int[] video) throws Exception {
        try {
            Method m = Class.forName("android.hardware.display.DisplayManager").getMethod("createVirtualDisplay", String.class, int.class, int.class, int.class, Surface.class);
            Object vd = m.invoke(null, "sinclair-stream", video[0], video[1], 0, surface);
            if (vd != null) return vd;
        } catch (NoSuchMethodException ignored) {
            // 이 Android 에는 없다 — SurfaceControl 로
        } catch (Exception e) {
            System.out.println("DisplayManager 미러 실패, SurfaceControl 로: " + e);
        }
        Class<?> sc = Class.forName("android.view.SurfaceControl");
        // Android 12+ 의 shell 은 보안 디스플레이를 만들 수 없다
        boolean secure = Build.VERSION.SDK_INT < Build.VERSION_CODES.R || (Build.VERSION.SDK_INT == Build.VERSION_CODES.R && !"S".equals(Build.VERSION.CODENAME));
        IBinder token = (IBinder) sc.getMethod("createDisplay", String.class, boolean.class).invoke(null, "sinclair-stream", secure);
        Object info = displayInfo();
        int layerStack = info.getClass().getField("layerStack").getInt(info);
        sc.getMethod("openTransaction").invoke(null);
        try {
            sc.getMethod("setDisplaySurface", IBinder.class, Surface.class).invoke(null, token, surface);
            sc.getMethod("setDisplayProjection", IBinder.class, int.class, Rect.class, Rect.class).invoke(null, token, 0, new Rect(0, 0, device[0], device[1]), new Rect(0, 0, video[0], video[1]));
            sc.getMethod("setDisplayLayerStack", IBinder.class, int.class).invoke(null, token, layerStack);
        } finally {
            sc.getMethod("closeTransaction").invoke(null);
        }
        return token;
    }

    private static void releaseMirror(Object display) {
        try {
            if (display instanceof IBinder) Class.forName("android.view.SurfaceControl").getMethod("destroyDisplay", IBinder.class).invoke(null, display);
            else if (display != null) display.getClass().getMethod("release").invoke(display);
        } catch (Exception ignored) { }
    }
}
