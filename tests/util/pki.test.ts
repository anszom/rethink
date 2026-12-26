import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as x509 from '@peculiar/x509'
import {
    createSelfSignedCA,
    loadIssuer,
    createServerCertificate,
    createCertificateRequest,
    signCertificateRequest,
} from '@/util/pki'

test('CA declares critical signing key usage and bounds issued certificate validity', async () => {
    const ca = await createSelfSignedCA(2)
    const certificate = new x509.X509Certificate(ca.cert)
    const usage = certificate.getExtension(x509.KeyUsagesExtension)
    assert.ok(usage)
    assert.equal(usage.critical, true)
    assert.equal(usage.usages, x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign)

    const issuer = await loadIssuer(ca)
    const server = await createServerCertificate('rethink.lan', issuer, 3650)
    const request = await createCertificateRequest('CN=device', 'ec-p256')
    const device = await signCertificateRequest(request.csr, issuer, '01', 3650)
    for (const pem of [server.cert, device]) {
        assert.equal(new x509.X509Certificate(pem).notAfter.getTime(), certificate.notAfter.getTime())
    }
    const short = await createServerCertificate('rethink.lan', issuer, 1)
    assert.ok(new x509.X509Certificate(short.cert).notAfter.getTime() < certificate.notAfter.getTime())
})

test('certificate issuance rejects expired CAs and invalid validity periods', async () => {
    const ca = await createSelfSignedCA(2)
    const issuer = await loadIssuer(ca)
    const request = await createCertificateRequest('CN=device', 'ec-p256')
    issuer.notAfter = new Date(Date.now() - 1)

    await assert.rejects(createServerCertificate('rethink.lan', issuer), /expired CA or invalid validity period/)
    await assert.rejects(signCertificateRequest(request.csr, issuer, '01'), /expired CA or invalid validity period/)

    issuer.notAfter = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
    await assert.rejects(createServerCertificate('rethink.lan', issuer, 0), /expired CA or invalid validity period/)
    await assert.rejects(signCertificateRequest(request.csr, issuer, '01', 0), /expired CA or invalid validity period/)
})
