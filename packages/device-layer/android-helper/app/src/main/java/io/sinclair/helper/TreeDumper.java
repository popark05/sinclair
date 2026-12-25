package io.sinclair.helper;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.Build;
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
    private int nextRef = 0;

    TreeDumper(AccessibilityService service) {
        this.service = service;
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

    private JSONObject toNode(AccessibilityNodeInfo node, int depth) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("ref", "@e" + (nextRef++));
        String role = roleOf(node);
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
            int count = node.getChildCount();
            for (int i = 0; i < count; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child == null) continue;
                try {
                    if (child.isVisibleToUser()) children.put(toNode(child, depth + 1));
                } finally {
                    recycle(child);
                }
            }
            if (children.length() > 0) o.put("children", children);
        }
        return o;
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
        if (node.isClickable()) return "button";
        return node.getChildCount() > 0 ? "group" : "view";
    }

    @SuppressWarnings("deprecation")
    private static void recycle(AccessibilityNodeInfo node) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) node.recycle();
    }
}
