// test/connectors/bambu-ca.test.js — the certificate authorities the Bambu Lab
// connector trusts (connectors/bambu-ca.js).
//
// A Bambu printer's certificate is signed by a per-model "device" authority,
// which Bambu's root signed. Some printers do not send that device authority's
// certificate on every port: a P3C sends it on its status and file ports and
// not on its camera port, so its camera was refused ("unable to verify the
// first certificate") until the bundle carried it (2026-12-10).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { BAMBU_CA_PEMS } = require("../../connectors/bambu-ca");

const certs = BAMBU_CA_PEMS.map(pem => new crypto.X509Certificate(pem));
const cn = c => (/CN=(.*)$/m.exec(c.subject) || [])[1];
const selfSigned = c => c.checkIssued(c) && c.verify(c.publicKey);

test("every certificate in the bundle is a certificate authority, and none is listed twice", () => {
  assert.ok(certs.length >= 8);
  for (const c of certs) assert.equal(c.ca, true, cn(c));
  assert.equal(new Set(certs.map(c => c.fingerprint256)).size, certs.length);
});

test("every device authority in the bundle is signed by a Bambu root that is also in it", () => {
  // So adding a device authority never widens what is trusted: the root that
  // signed it was trusted already.
  const roots = certs.filter(selfSigned);
  assert.ok(roots.length >= 1);
  for (const c of certs.filter(c => !selfSigned(c))) {
    const signer = certs.find(r => r !== c && c.checkIssued(r) && c.verify(r.publicKey));
    assert.ok(signer, cn(c) + " is signed by a certificate in the bundle");
    assert.match(cn(signer), /^BBL CA/, cn(c) + " chains to a Bambu authority");
  }
});

test("the device authorities of the printers SnapCon has met are in the bundle", () => {
  const names = certs.map(cn);
  assert.ok(names.includes("BBL Device CA N7-V2"), "P2S");
  // The P3C: its camera port sends the printer's certificate alone.
  assert.ok(names.includes("BBL Device CA N10"), "P3C");
});
