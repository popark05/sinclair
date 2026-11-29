package io.sinclair.sample.shop;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 장바구니: 줄마다 수량 조절·삭제, 쿠폰, 금액, 결제 */
public class CartActivity extends Activity {
    private LinearLayout lines;
    private TextView couponMessage, subtotal, discount, total;
    private Button checkout;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Shop shop = Shop.get(this);
        LinearLayout root = Ui.column(this);
        root.addView(Ui.text(this, R.id.persist_note, "장바구니는 앱을 다시 열어도 그대로 남아요", 13));
        lines = new LinearLayout(this);
        lines.setOrientation(LinearLayout.VERTICAL);
        root.addView(lines);

        LinearLayout couponRow = Ui.row(this);
        EditText coupon = new EditText(this);
        coupon.setId(R.id.coupon);
        coupon.setHint("쿠폰 코드");
        coupon.setSingleLine(true);
        coupon.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
        couponRow.addView(coupon, Ui.weight(1));
        Button apply = Ui.button(this, R.id.apply_coupon, "쿠폰 적용", null);
        couponRow.addView(apply);
        root.addView(couponRow);
        couponMessage = Ui.text(this, R.id.coupon_message, "", 14);
        root.addView(couponMessage);
        apply.setOnClickListener(v -> { couponMessage.setText(shop.applyCoupon(coupon.getText().toString())); render(); });

        subtotal = Ui.text(this, R.id.subtotal, "", 16);
        discount = Ui.text(this, R.id.discount, "", 16);
        total = Ui.text(this, R.id.total, "", 20);
        root.addView(subtotal);
        root.addView(discount);
        root.addView(total);
        checkout = Ui.button(this, R.id.checkout, Shop.checkoutLabel(), null);
        checkout.setOnClickListener(v -> startActivity(new Intent(this, DoneActivity.class)));
        root.addView(checkout);

        LinearLayout bottom = Ui.row(this);
        Button clear = Ui.button(this, R.id.clear_cart, "전체 삭제", null);
        clear.setOnClickListener(v -> { shop.clear(); couponMessage.setText(""); render(); });
        Button keep = Ui.button(this, R.id.keep_shopping, "계속 쇼핑", null);
        keep.setOnClickListener(v -> finish());
        bottom.addView(clear);
        bottom.addView(keep);
        root.addView(bottom);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(root);
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        render();
    }

    private void render() {
        Shop shop = Shop.get(this);
        lines.removeAllViews();
        if (shop.lines.isEmpty()) lines.addView(Ui.text(this, R.id.empty, "장바구니가 비어 있어요", 16));
        for (String name : shop.names()) {
            LinearLayout row = Ui.row(this);
            row.addView(Ui.text(this, R.id.line_name, name, 18), Ui.weight(1));
            Button minus = Ui.button(this, R.id.minus, "−", name + " 수량 줄이기");
            minus.setOnClickListener(v -> { shop.decrease(name); render(); });
            row.addView(minus);
            row.addView(Ui.text(this, R.id.qty, String.valueOf(shop.lines.get(name)), 18));
            Button plus = Ui.button(this, R.id.plus, "+", name + " 수량 늘리기");
            plus.setOnClickListener(v -> { shop.increase(name); render(); });
            row.addView(plus);
            row.addView(Ui.text(this, R.id.line_price, Shop.won(shop.linePrice(name)), 16), Ui.weight(1));
            Button remove = Ui.button(this, R.id.remove, "삭제", name + " 삭제");
            remove.setOnClickListener(v -> { shop.remove(name); render(); });
            row.addView(remove);
            lines.addView(row);
        }
        subtotal.setText("상품 금액 " + Shop.won(shop.subtotal()));
        discount.setText("할인 -" + Shop.won(shop.discount()));
        discount.setVisibility(shop.couponApplied ? View.VISIBLE : View.GONE);
        total.setText("합계 " + Shop.won(shop.total()));
        checkout.setEnabled(shop.canCheckout());
    }
}
