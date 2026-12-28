Test-only certificates for `test/cert-pin.test.mjs`, made with the same profile as
`deploy/retail-local/linux-offline/lan.sh` (P-256 shop CA with pathlen 0, leaf with IP SAN
192.168.1.10 and serverAuth). Their private keys were discarded; nothing here can serve TLS.
`pins.txt` holds the OpenSSL-computed `sha256/` SPKI pins the test compares against.
The test checks validity at a time inside the certificates' own validity window, so it keeps
passing after they expire.
