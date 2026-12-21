#import <Foundation/Foundation.h>
#import <Security/Security.h>

NS_ASSUME_NONNULL_BEGIN

/// `sha256/<base64 SHA-256 of the DER SubjectPublicKeyInfo>`, the form OpenSSL and the pairing QR use.
FOUNDATION_EXPORT NSString *_Nullable BmsShopTrustSpkiPin(SecCertificateRef certificate);
FOUNDATION_EXPORT BOOL BmsShopTrustIsPin(NSString *value);
FOUNDATION_EXPORT BOOL BmsShopTrustIsPrivateIPv4(NSString *host);

/// YES only when the presented chain contains the CA whose key matches `pin` and the platform
/// validates the chain for `host` with that CA as the single anchor (no system roots, no network
/// fetch). The trust object is left configured that way so it can back a URL credential.
FOUNDATION_EXPORT BOOL BmsShopTrustEvaluate(SecTrustRef trust, NSString *host, NSString *pin);

NS_ASSUME_NONNULL_END
