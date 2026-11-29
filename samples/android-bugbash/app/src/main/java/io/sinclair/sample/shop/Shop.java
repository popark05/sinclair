package io.sinclair.sample.shop;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 샘플 상점의 상태와 계산. 심은 결함은 모두 이 클래스의 FIXED 분기에 모여 있다(answer-key.md 의 D1~D6).
 * 화면(Activity)은 여기서 값을 받아 그리기만 한다.
 */
final class Shop {
    static final boolean FIXED = BuildConfig.FIXED;

    static final class Product {
        final String name;
        final int price;
        Product(String name, int price) { this.name = name; this.price = price; }
    }

    static final List<Product> PRODUCTS = List.of(new Product("사과", 1200), new Product("우유", 2500), new Product("식빵", 3000));
    static final String COUPON = "WELCOME10";
    private static final String PREFS = "cart";

    private static Shop instance;
    /** 상품 이름 → 수량(담은 순서) */
    final Map<String, Integer> lines = new LinkedHashMap<>();
    boolean couponApplied;
    private final SharedPreferences prefs;

    private Shop(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        // D3 재시작 뒤 상태 유실: 결함판은 저장한 장바구니를 읽지 않는다(화면은 "다시 열어도 남는다" 고 말한다)
        if (FIXED) for (Product p : PRODUCTS) { int q = prefs.getInt(p.name, 0); if (q != 0) lines.put(p.name, q); }
    }

    static Shop get(Context context) {
        if (instance == null) instance = new Shop(context);
        return instance;
    }

    static Product product(String name) {
        for (Product p : PRODUCTS) if (p.name.equals(name)) return p;
        throw new IllegalArgumentException(name);
    }

    void add(String name) { Integer q = lines.get(name); lines.put(name, q == null ? 1 : q + 1); save(); }

    void increase(String name) { add(name); }

    /** D5 음수 수량: 결함판은 1 아래로도 내려간다(0, -1, …). 수정판은 1 에서 멈춘다(버튼은 켜 둔다 — 줄을 지우는 것은 '삭제') */
    void decrease(String name) {
        Integer q = lines.get(name);
        if (q == null) return;
        lines.put(name, FIXED ? Math.max(1, q - 1) : q - 1);
        save();
    }

    void remove(String name) { lines.remove(name); save(); }

    void clear() { lines.clear(); couponApplied = false; save(); }

    int count() { int n = 0; for (int q : lines.values()) n += q; return n; }

    /** D2 잘못된 합계: 결함판은 수량을 곱하지 않는다 */
    int subtotal() {
        int sum = 0;
        for (Map.Entry<String, Integer> e : lines.entrySet()) sum += product(e.getKey()).price * (FIXED ? e.getValue() : Integer.signum(e.getValue()));
        return sum;
    }

    int linePrice(String name) { return product(name).price * lines.get(name); }

    int discount() { return couponApplied ? subtotal() / 10 : 0; }

    int total() { return subtotal() - discount(); }

    /** 쿠폰 적용. 돌려준 문구를 화면이 보인다. D4 오류 화면 없음: 결함판은 쓸 수 없는 쿠폰에 아무 문구도 없다 */
    String applyCoupon(String code) {
        if (COUPON.equalsIgnoreCase(code.trim())) { couponApplied = true; return "쿠폰이 적용되었습니다"; }
        return FIXED ? "사용할 수 없는 쿠폰입니다" : "";
    }

    /** D1 문구 오류 */
    static String checkoutLabel() { return FIXED ? "결제하기" : "결재하기"; }

    /** D6 빈 장바구니 결제: 결함판은 비어 있어도 결제된다(0원 주문) */
    boolean canCheckout() { return !FIXED || !lines.isEmpty(); }

    List<String> names() { return new ArrayList<>(lines.keySet()); }

    static String won(int n) { return String.format(Locale.US, "%,d원", n); }

    private void save() {
        SharedPreferences.Editor e = prefs.edit().clear();
        for (Map.Entry<String, Integer> l : lines.entrySet()) e.putInt(l.getKey(), l.getValue());
        e.apply();
    }
}
