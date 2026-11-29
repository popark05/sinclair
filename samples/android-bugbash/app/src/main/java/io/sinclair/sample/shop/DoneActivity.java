package io.sinclair.sample.shop;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;

/** 주문 완료: 결제 금액을 보이고, 처음으로 가면 장바구니를 비운다 */
public class DoneActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Shop shop = Shop.get(this);
        LinearLayout root = Ui.column(this);
        root.addView(Ui.text(this, 0, "주문이 완료되었습니다", 22));
        root.addView(Ui.text(this, R.id.paid, "결제 금액 " + Shop.won(shop.total()), 18));
        Button home = Ui.button(this, R.id.go_home, "처음으로", null);
        home.setOnClickListener(v -> {
            shop.clear();
            startActivity(new Intent(this, ProductsActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            finish();
        });
        root.addView(home);
        setContentView(root);
    }
}
