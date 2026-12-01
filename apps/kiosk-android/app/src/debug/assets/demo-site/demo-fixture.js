(() => {
  "use strict";
  const token = "A".repeat(43);
  const endpoint = `/api/bms/restaurant-kiosk/${token}`;
  const pagePath = `/kiosk/${token}`;
  const products = [
    { sku: "FIXTURE-RICE", name: "ข้าวผัด (ตัวอย่าง)", category: "อาหารจานเดียว", price: 70,
      imageUrl: null, sellable: true, availability: "AVAILABLE",
      availableSizes: [{ size: "ธรรมดา", available: true }] },
    { sku: "FIXTURE-TEA", name: "ชาเย็น (ตัวอย่าง)", category: "เครื่องดื่ม", price: 45,
      imageUrl: null, sellable: true, availability: "AVAILABLE",
      availableSizes: [{ size: "แก้ว", available: true }] },
    { sku: "FIXTURE-WATER", name: "น้ำเปล่า (ตัวอย่าง)", category: "เครื่องดื่ม", price: 15,
      imageUrl: null, sellable: true, availability: "AVAILABLE", availableSizes: [] },
  ];
  let serviceMode = "TAKEAWAY";
  const originalFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  }));
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin) throw new TypeError("Offline demo cannot use the network");
    if (url.pathname !== endpoint) {
      if (url.pathname === pagePath || url.pathname.startsWith("/_next/static/"))
        return originalFetch(input, init);
      return reply({ error: "Offline fixture only" }, 404);
    }
    const method = init.method || (input instanceof Request ? input.method : "GET");
    if (method === "GET") return reply(url.searchParams.has("submissionId")
      ? { status: "PENDING", serviceMode, payment: { state: "NOT_AVAILABLE" } }
      : { storeName: "ร้านทดลอง (Fixture)", locationName: "สาขาทดสอบ", readiness: "READY",
        items: products, attractImages: [] });
    if (method !== "POST") return reply({ error: "Offline fixture only" }, 405);
    let body;
    try { body = JSON.parse(init.body || (input instanceof Request ? await input.clone().text() : "")); }
    catch { return reply({ error: "Invalid fixture JSON" }, 400); }
    if (body.action === "detail") {
      const item = products.find((product) => product.sku === body.sku);
      if (!item) return reply({ error: "Unknown fixture item" }, 404);
      return reply({ sku: item.sku, productName: item.name, size: body.size ?? null,
        packCode: "BASE", unitName: item.sku === "FIXTURE-TEA" ? "แก้ว" : "จาน",
        packPrice: item.price, modifiers: [] });
    }
    if (body.action === "submit") {
      serviceMode = body.serviceMode === "DINE_IN" ? "DINE_IN" : "TAKEAWAY";
      return reply({ submissionId: "11111111-1111-4111-8111-111111111111",
        status: "PENDING", replayed: false }, 201);
    }
    if (body.action === "status") return reply({ status: "PENDING", serviceMode,
      payment: { state: "NOT_AVAILABLE" } });
    return reply({ error: "Unknown fixture action" }, 400);
  };
})();
