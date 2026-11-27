import AVFoundation
import Foundation

private enum ImportFailure: Int32, Error {
    case unreadable = 2
    case noAudio = 3
    case tooLong = 4
    case writeFailed = 5
}

@main
struct MediaImport {
    static func main() async {
        guard CommandLine.arguments.count == 2 else { exit(2) }
        do {
            try await decode(URL(fileURLWithPath: CommandLine.arguments[1]))
        } catch let failure as ImportFailure {
            exit(failure.rawValue)
        } catch {
            exit(ImportFailure.unreadable.rawValue)
        }
    }

    private static func decode(_ url: URL) async throws {
        let restrictions: AVAssetReferenceRestrictions = [.forbidLocalReferenceToLocal, .forbidLocalReferenceToRemote]
        let asset = AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: restrictions.rawValue])
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else {
            throw ImportFailure.noAudio
        }

        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 16000,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ]
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw ImportFailure.unreadable }
        reader.add(output)
        guard reader.startReading() else { throw ImportFailure.unreadable }

        var bytesWritten = 0
        while let sample = output.copyNextSampleBuffer() {
            try autoreleasepool {
                guard let format = CMSampleBufferGetFormatDescription(sample),
                      let audio = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
                      audio.mFormatID == kAudioFormatLinearPCM, audio.mSampleRate == 16000,
                      audio.mChannelsPerFrame == 1, audio.mBitsPerChannel == 16,
                      let block = CMSampleBufferGetDataBuffer(sample) else {
                    throw ImportFailure.unreadable
                }
                let length = CMBlockBufferGetDataLength(block)
                guard length == CMSampleBufferGetNumSamples(sample) * 2 else { throw ImportFailure.unreadable }
                guard bytesWritten + length <= Int(UInt32.max) - 36 else { throw ImportFailure.tooLong }
                var data = Data(count: length)
                let copied = data.withUnsafeMutableBytes { bytes -> OSStatus in
                    guard let destination = bytes.baseAddress else { return noErr }
                    return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: destination)
                }
                guard copied == noErr else { throw ImportFailure.unreadable }
                do {
                    try FileHandle.standardOutput.write(contentsOf: data)
                } catch {
                    throw ImportFailure.writeFailed
                }
                bytesWritten += length
            }
        }
        guard reader.status == .completed else { throw ImportFailure.unreadable }
        guard bytesWritten > 0 else { throw ImportFailure.noAudio }
    }
}
