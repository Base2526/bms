#import "BmsShopTrustVerifier.h"

#import <CommonCrypto/CommonDigest.h>

// Reads one DER TLV at *offset. Short and long (up to 4 length bytes) forms only.
static BOOL BmsReadTLV(const uint8_t *bytes, size_t length, size_t *offset, uint8_t *tag, size_t *contentStart,
                       size_t *contentLength)
{
  size_t i = *offset;
  if (i + 2 > length) return NO;
  *tag = bytes[i++];
  size_t value = bytes[i++];
  if (value & 0x80) {
    size_t count = value & 0x7f;
    if (count == 0 || count > 4 || i + count > length) return NO;
    value = 0;
    for (size_t k = 0; k < count; k++) value = (value << 8) | bytes[i++];
  }
  if (value > length - i) return NO;
  *contentStart = i;
  *contentLength = value;
  *offset = i + value;
  return YES;
}

// Certificate ::= SEQUENCE { tbsCertificate, ... }; TBSCertificate ::= SEQUENCE { [0] version OPTIONAL,
// serialNumber, signature, issuer, validity, subject, subjectPublicKeyInfo, ... } (RFC 5280).
static NSData *_Nullable BmsSubjectPublicKeyInfo(NSData *der)
{
  const uint8_t *bytes = der.bytes;
  size_t length = der.length, offset = 0, start = 0, size = 0;
  uint8_t tag = 0;
  if (!BmsReadTLV(bytes, length, &offset, &tag, &start, &size) || tag != 0x30) return nil;
  size_t certificateEnd = start + size;
  offset = start;
  if (!BmsReadTLV(bytes, certificateEnd, &offset, &tag, &start, &size) || tag != 0x30) return nil;
  size_t tbsEnd = start + size;
  offset = start;
  if (!BmsReadTLV(bytes, tbsEnd, &offset, &tag, &start, &size)) return nil;
  if (tag == 0xa0 && !BmsReadTLV(bytes, tbsEnd, &offset, &tag, &start, &size)) return nil; // serialNumber
  if (tag != 0x02) return nil;
  for (int field = 0; field < 4; field++) { // signature, issuer, validity, subject
    if (!BmsReadTLV(bytes, tbsEnd, &offset, &tag, &start, &size) || tag != 0x30) return nil;
  }
  size_t spkiStart = offset;
  if (!BmsReadTLV(bytes, tbsEnd, &offset, &tag, &start, &size) || tag != 0x30) return nil;
  return [der subdataWithRange:NSMakeRange(spkiStart, offset - spkiStart)];
}

NSString *BmsShopTrustSpkiPin(SecCertificateRef certificate)
{
  NSData *der = CFBridgingRelease(SecCertificateCopyData(certificate));
  NSData *spki = der ? BmsSubjectPublicKeyInfo(der) : nil;
  if (spki == nil) return nil;
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(spki.bytes, (CC_LONG)spki.length, digest);
  NSData *hash = [NSData dataWithBytes:digest length:sizeof digest];
  return [@"sha256/" stringByAppendingString:[hash base64EncodedStringWithOptions:0]];
}

BOOL BmsShopTrustIsPin(NSString *value)
{
  static NSRegularExpression *pattern;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    pattern = [NSRegularExpression regularExpressionWithPattern:@"^sha256/[A-Za-z0-9+/]{43}=$" options:0 error:nil];
  });
  return [pattern numberOfMatchesInString:value options:0 range:NSMakeRange(0, value.length)] == 1;
}

BOOL BmsShopTrustIsPrivateIPv4(NSString *host)
{
  NSArray<NSString *> *parts = [host componentsSeparatedByString:@"."];
  if (parts.count != 4) return NO;
  int octets[4];
  for (NSUInteger i = 0; i < 4; i++) {
    NSString *part = parts[i];
    if (part.length == 0 || part.length > 3) return NO;
    if (part.length > 1 && [part hasPrefix:@"0"]) return NO;
    NSCharacterSet *nonDigits = [[NSCharacterSet decimalDigitCharacterSet] invertedSet];
    if ([part rangeOfCharacterFromSet:nonDigits].location != NSNotFound) return NO;
    octets[i] = part.intValue;
    if (octets[i] > 255) return NO;
  }
  return octets[0] == 10 || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] == 192 && octets[1] == 168);
}

BOOL BmsShopTrustEvaluate(SecTrustRef trust, NSString *host, NSString *pin)
{
  if (trust == NULL || !BmsShopTrustIsPin(pin) || !BmsShopTrustIsPrivateIPv4(host)) return NO;
  NSArray *chain = CFBridgingRelease(SecTrustCopyCertificateChain(trust));
  if (chain.count < 2 || chain.count > 6) return NO;
  id anchor = nil;
  for (NSUInteger i = 1; i < chain.count; i++) {
    if ([BmsShopTrustSpkiPin((__bridge SecCertificateRef)chain[i]) isEqualToString:pin]) {
      anchor = chain[i];
      break;
    }
  }
  if (anchor == nil) return NO;
  SecPolicyRef policy = SecPolicyCreateSSL(true, (__bridge CFStringRef)host);
  OSStatus status = SecTrustSetPolicies(trust, policy);
  CFRelease(policy);
  if (status != errSecSuccess) return NO;
  if (SecTrustSetAnchorCertificates(trust, (__bridge CFArrayRef) @[ anchor ]) != errSecSuccess) return NO;
  if (SecTrustSetAnchorCertificatesOnly(trust, true) != errSecSuccess) return NO;
  SecTrustSetNetworkFetchAllowed(trust, false);
  CFErrorRef error = NULL;
  BOOL trusted = SecTrustEvaluateWithError(trust, &error);
  if (error) CFRelease(error);
  return trusted;
}
