package io.sinclair.sample.shop;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;

/** 처음 화면: 상품 목록과 장바구니 버튼 */
public class ProductsActivity extends Activity {
    private Button openCart;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Shop shop = Shop.get(this);
        LinearLayout root = Ui.column(this);
        root.addView(Ui.text(this, 0, "오늘의 상품", 22));
        for (Shop.Product p : Shop.PRODUCTS) {
            LinearLayout row = Ui.row(this);
            row.addView(Ui.text(this, R.id.product_name, p.name, 18), Ui.weight(1));
            row.addView(Ui.text(this, R.id.product_price, Shop.won(p.price), 16), Ui.weight(1));
            Button add = Ui.button(this, R.id.add, "담기", p.name + " 담기");
            add.setOnClickListener(v -> { shop.add(p.name); refresh(); });
            row.addView(add);
            root.addView(row);
        }
        openCart = Ui.button(this, R.id.open_cart, "", null);
        openCart.setOnClickListener(v -> startActivity(new Intent(this, CartActivity.class)));
        root.addView(openCart);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(root);
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void refresh() { openCart.setText("장바구니 (" + Shop.get(this).count() + ")"); }
}
