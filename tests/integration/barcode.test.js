const bcrypt = require("bcryptjs");
const request = require("supertest");
const app = require("../../app");
const User = require("../../src/models/User");
const Medicine = require("../../src/models/Medicine");

async function adminToken() {
  const passwordHash = await bcrypt.hash("pass123", 10);
  await User.create({
    name: "Admin",
    email: "barcode@test.com",
    passwordHash,
    role: "admin",
  });
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: "barcode@test.com", password: "pass123" });
  return res.body.token;
}

describe("medicine barcodes", () => {
  let token;
  const put = (id, body) =>
    request(app)
      .put(`/api/admin/medicines/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);

  beforeEach(async () => {
    token = await adminToken();
  });

  it("saves a barcode and finds the medicine by it", async () => {
    const med = await Medicine.create({ name: "Dolo 650" });
    expect((await put(med._id, { barcode: " 8901234 567890 " })).status).toBe(
      200,
    );
    const res = await request(app).get("/api/medicines/barcode/8901234567890");
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Dolo 650");
  });

  it("rejects a barcode with invalid characters or length", async () => {
    const med = await Medicine.create({ name: "Dolo 650" });
    expect((await put(med._id, { barcode: "ab" })).status).toBe(400);
    expect((await put(med._id, { barcode: "abc 12!" })).status).toBe(400);
    expect((await put(med._id, { barcode: "1234567" })).status).toBe(400);
  });

  it("saves a Code 128 alphanumeric barcode and finds the medicine by it", async () => {
    const med = await Medicine.create({ name: "Dolo 650" });
    expect((await put(med._id, { barcode: "MED-00123" })).status).toBe(200);
    const res = await request(app).get("/api/medicines/barcode/MED-00123");
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Dolo 650");
  });

  it("rejects a barcode already used by another medicine", async () => {
    await Medicine.create({ name: "Crocin", barcode: "8901234567890" });
    const med = await Medicine.create({ name: "Dolo 650" });
    const res = await put(med._id, { barcode: "8901234567890" });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("Crocin");
  });

  it("clears a barcode when sent empty", async () => {
    const med = await Medicine.create({
      name: "Dolo 650",
      barcode: "8901234567890",
    });
    await put(med._id, { barcode: "" });
    expect((await Medicine.findById(med._id)).barcode).toBeUndefined();
  });
});
