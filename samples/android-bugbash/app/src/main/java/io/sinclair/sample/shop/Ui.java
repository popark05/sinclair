package io.sinclair.sample.shop;

import android.content.Context;
import android.util.TypedValue;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 코드로 뷰를 만드는 작은 도우미. id 는 res/values/ids.xml 의 것(= 러너 testId) */
final class Ui {
    private Ui() {}

    static TextView text(Context c, int id, String s, float sp) {
        TextView t = new TextView(c);
        if (id != 0) t.setId(id);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setPadding(0, dp(c, 6), 0, dp(c, 6));
        return t;
    }

    /** description 이 있으면 접근성 이름(러너 getByRole name). 같은 글자의 버튼이 여러 개일 때 구별한다 */
    static Button button(Context c, int id, String s, String description) {
        Button b = new Button(c);
        if (id != 0) b.setId(id);
        b.setText(s);
        b.setAllCaps(false);
        if (description != null) b.setContentDescription(description);
        return b;
    }

    static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(android.view.Gravity.CENTER_VERTICAL);
        return l;
    }

    static LinearLayout column(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        int p = dp(c, 16);
        l.setPadding(p, p, p, p);
        return l;
    }

    static LinearLayout.LayoutParams weight(float w) { return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, w); }

    static int dp(Context c, int v) { return Math.round(v * c.getResources().getDisplayMetrics().density); }
}
