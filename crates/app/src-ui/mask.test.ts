import { expect, it } from "vitest";
import { maskPersonal } from "./mask";

it("masks e-mail, IBAN, phone and 9-digit numbers but keeps normal text", () => {
  expect(maskPersonal("mail anna@harbor.nl now")).toBe("mail [email] now");
  expect(maskPersonal("pay NL91 ABNA 0417 1643 00 today")).toBe("pay [iban] today");
  expect(maskPersonal("call +31 6 1234 5678 or 06-12345678")).toBe("call [phone] or [phone]");
  expect(maskPersonal("id 123456789 here")).toBe("id [number] here");
  expect(maskPersonal("we need 500 employees and 12 reports")).toBe("we need 500 employees and 12 reports");
});
