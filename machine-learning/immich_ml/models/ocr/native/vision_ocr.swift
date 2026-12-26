import CoreGraphics
import Foundation
import Vision

private struct VisionOcrItem: Encodable {
    let t: String
    let bs: Float
    let ts: Float
    let b: [Float]
}

private struct VisionOcrResponse: Encodable {
    let items: [VisionOcrItem]
    let error: String?
}

@inline(__always)
private func clamp01(_ value: CGFloat) -> Float {
    if value <= 0 {
        return 0
    }
    if value >= 1 {
        return 1
    }
    return Float(value)
}

private func encodeResponse(_ response: VisionOcrResponse) -> UnsafeMutablePointer<CChar>? {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(response),
          let json = String(data: data, encoding: .utf8) else {
        return strdup("{\"items\":[],\"error\":\"json_encode_failed\"}")
    }
    return strdup(json)
}

@_cdecl("vision_ocr_available")
public func visionOcrAvailable() -> Int32 {
    return 1
}

@_cdecl("vision_ocr_free")
public func visionOcrFree(_ ptr: UnsafeMutablePointer<CChar>?) {
    if let ptr = ptr {
        free(ptr)
    }
}

@_cdecl("vision_ocr_recognize_rgba")
public func visionOcrRecognizeRgba(
    _ rgbaPtr: UnsafePointer<UInt8>?,
    _ width: Int32,
    _ height: Int32,
    _ recognitionLevel: Int32,
    _ minScore: Float,
    _ usesLanguageCorrection: Int32
) -> UnsafeMutablePointer<CChar>? {
    return autoreleasepool {
        guard let rgbaPtr = rgbaPtr, width > 0, height > 0 else {
            return encodeResponse(VisionOcrResponse(items: [], error: "invalid_image_buffer"))
        }

        let w = Int(width)
        let h = Int(height)
        let bytesPerRow = w * 4
        let byteCount = bytesPerRow * h

        let data = Data(bytesNoCopy: UnsafeMutableRawPointer(mutating: rgbaPtr), count: byteCount, deallocator: .none)
        guard let provider = CGDataProvider(data: data as CFData) else {
            return encodeResponse(VisionOcrResponse(items: [], error: "cg_provider_failed"))
        }

        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue)

        guard let cgImage = CGImage(
            width: w,
            height: h,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo,
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        ) else {
            return encodeResponse(VisionOcrResponse(items: [], error: "cg_image_failed"))
        }

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = (recognitionLevel == 1) ? .fast : .accurate
        request.usesLanguageCorrection = (usesLanguageCorrection != 0)
        request.automaticallyDetectsLanguage = (recognitionLevel == 0)
        if #available(macOS 13.0, *) {
            request.revision = VNRecognizeTextRequestRevision3
        }

        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
        do {
            try handler.perform([request])
        } catch {
            return encodeResponse(VisionOcrResponse(items: [], error: error.localizedDescription))
        }

        let observations = request.results ?? []
        var items: [VisionOcrItem] = []
        items.reserveCapacity(observations.count)

        for observation in observations {
            guard let candidate = observation.topCandidates(1).first else {
                continue
            }
            let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                continue
            }

            let textScore = candidate.confidence
            let boxScore = observation.confidence
            if textScore < minScore {
                continue
            }

            let quad: VNRectangleObservation
            if let range = candidate.string.range(of: text),
               let precise = try? candidate.boundingBox(for: range) {
                quad = precise
            } else {
                quad = observation
            }

            let box: [Float] = [
                clamp01(quad.topLeft.x),
                clamp01(1.0 - quad.topLeft.y),
                clamp01(quad.topRight.x),
                clamp01(1.0 - quad.topRight.y),
                clamp01(quad.bottomRight.x),
                clamp01(1.0 - quad.bottomRight.y),
                clamp01(quad.bottomLeft.x),
                clamp01(1.0 - quad.bottomLeft.y),
            ]
            items.append(VisionOcrItem(t: text, bs: boxScore, ts: textScore, b: box))
        }

        return encodeResponse(VisionOcrResponse(items: items, error: nil))
    }
}
