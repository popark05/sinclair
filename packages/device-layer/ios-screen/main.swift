// sinclair-ios-screen(ios-live 01): USB 로 연결된 iPhone 의 화면을 macOS AVFoundation(QuickTime 과 같은 화면 캡처 장치)으로 받아
// protocol stream-frames 형식으로 표준 출력에 낸다 — 설정(JSON, codec jpeg) + JPEG 프레임. 호스트(device-layer iOS 백엔드)가 띄우고 표준 입력을 닫으면 끝난다.
//   sinclair-ios-screen <UDID> [최대 변 px=1280] [초당 프레임=15] [JPEG 품질 0~1=0.6]
// CoreMediaIO 의 "화면 캡처 장치 허용" 을 켜야 iPhone 이 캡처 장치(muxed)로 나타난다(몇 초 걸림). 처음 실행은 macOS 카메라 권한을 물을 수 있다.
// 오류는 표준 오류에 한 줄로, 종료 코드 2(인자)·3(장치 없음)·4(권한)·5(세션).
import AVFoundation
import CoreImage
import CoreMediaIO
import Foundation
import Darwin

/** 카메라 권한(TCC)을 판정받는 '책임 앱' — 자식 프로세스는 자기를 띄운 앱의 권한을 쓴다. 비공개 API 라 dlsym 로, 없으면 빈 값 */
func responsibleApp() -> String {
  typealias Fn = @convention(c) (pid_t) -> pid_t
  guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return "" }
  let pid = unsafeBitCast(sym, to: Fn.self)(getpid())
  var buf = [CChar](repeating: 0, count: 4096)
  guard proc_pidpath(pid, &buf, UInt32(buf.count)) > 0 else { return "" }
  let path = String(cString: buf)
  if let r = path.range(of: ".app/") { return String(path[..<r.lowerBound].split(separator: "/").last ?? "") + ".app" }
  return path
}
func appForPermission() -> String { let a = responsibleApp(); return a.isEmpty ? "이 프로세스를 띄운 앱(Sinclair Studio·터미널)" : a }

setvbuf(stdout, nil, _IOFBF, 1 << 20)
let args = CommandLine.arguments
guard args.count >= 2 else { FileHandle.standardError.write("사용: sinclair-ios-screen <UDID> [최대 변] [fps] [품질]\n".data(using: .utf8)!); exit(2) }
let udid = args[1]
let maxSize = args.count > 2 ? Int(args[2]) ?? 1280 : 1280
let fps = args.count > 3 ? Double(args[3]) ?? 15 : 15
let quality = args.count > 4 ? Double(args[4]) ?? 0.6 : 0.6
let norm = { (s: String) in s.lowercased().replacingOccurrences(of: "-", with: "") }

func debug(_ m: String) { if ProcessInfo.processInfo.environment["SINCLAIR_IOS_SCREEN_DEBUG"] != nil { FileHandle.standardError.write("[ios-screen] \(m)\n".data(using: .utf8)!) } }
/** 오류 문구에서 기기 이름(소유자 이름이 들어 있다 — "○○의 iPhone")을 뺀다 */
var deviceName = ""
func fail(_ code: Int32, _ message: String) -> Never {
  let clean = deviceName.isEmpty ? message : message.replacingOccurrences(of: deviceName, with: "iPhone")
  FileHandle.standardError.write("\(clean)\n".data(using: .utf8)!)
  exit(code)
}

/** CoreMediaIO: 화면 캡처 장치(연결된 iOS 기기) 허용 — QuickTime 이 하는 것과 같다 */
func allowScreenCaptureDevices() {
  var prop = CMIOObjectPropertyAddress(mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyAllowScreenCaptureDevices), mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal), mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain))
  var allow: UInt32 = 1
  CMIOObjectSetPropertyData(CMIOObjectID(kCMIOObjectSystemObject), &prop, 0, nil, UInt32(MemoryLayout<UInt32>.size), &allow)
}

func findDevice() -> AVCaptureDevice? {
  let types: [AVCaptureDevice.DeviceType] = [.external]
  let found = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .muxed, position: .unspecified).devices
  return found.first { norm($0.uniqueID) == norm(udid) }
}

func writeFrame(kind: UInt8, body: Data) {
  var header = Data([kind, 0])
  var len = UInt32(body.count).bigEndian
  header.append(Data(bytes: &len, count: 4))
  FileHandle.standardOutput.write(header + body)
}

final class Sink: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  let context = CIContext(options: [.useSoftwareRenderer: false])
  let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
  var lastSize = (0, 0)
  var lastAt = 0.0
  var received = 0
  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    received += 1
    if received == 1 || received % 30 == 0 { debug("받은 프레임 \(received)") }
    let now = CACurrentMediaTime()
    if now - lastAt < 1.0 / fps { return }
    lastAt = now
    guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    var image = CIImage(cvPixelBuffer: pixels)
    let w = Int(image.extent.width), h = Int(image.extent.height)
    let k = max(w, h) > maxSize ? Double(maxSize) / Double(max(w, h)) : 1.0
    if k < 1 { image = image.transformed(by: CGAffineTransform(scaleX: k, y: k)) }
    let vw = Int((Double(w) * k).rounded()), vh = Int((Double(h) * k).rounded())
    if (w, h) != lastSize {
      lastSize = (w, h)
      let config = "{\"codec\":\"jpeg\",\"width\":\(vw),\"height\":\(vh),\"deviceWidth\":\(w),\"deviceHeight\":\(h)}"
      writeFrame(kind: 1, body: config.data(using: .utf8)!)
    }
    guard let jpeg = context.jpegRepresentation(of: image, colorSpace: colorSpace, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: quality]) else { return }
    writeFrame(kind: 3, body: jpeg)
    fflush(stdout)
  }
}

switch AVCaptureDevice.authorizationStatus(for: .video) {
case .denied, .restricted: fail(4, "macOS 카메라 권한이 거부됨 — 시스템 설정 > 개인정보 보호 및 보안 > 카메라 에서 \(appForPermission()) 를 허용")
case .notDetermined:
  // 표지(ios-screen.ts PERMISSION_WAIT_MARK): 호스트는 이 줄을 보면 사람이 누를 때까지 끊김으로 보지 않는다
  FileHandle.standardError.write("카메라 권한을 묻는 중 — \(appForPermission()) 의 권한 창에서 '허용'\n".data(using: .utf8)!)
  let sem = DispatchSemaphore(value: 0)
  AVCaptureDevice.requestAccess(for: .video) { _ in sem.signal() }
  sem.wait()
default: break
}

debug("카메라 권한 \(AVCaptureDevice.authorizationStatus(for: .video).rawValue) (3=허용)")
allowScreenCaptureDevices()
var device: AVCaptureDevice?
let deadline = Date().addingTimeInterval(10)
while device == nil && Date() < deadline {
  device = findDevice()
  if device == nil { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
}
guard let device else {
  let seen = AVCaptureDevice.DiscoverySession(deviceTypes: [.external], mediaType: .muxed, position: .unspecified).devices.map { "…\($0.uniqueID.suffix(4))" }
  fail(3, "화면 캡처 장치에 …\(udid.suffix(4)) 가 없음 — 잠금 해제·'이 컴퓨터를 신뢰' 확인. 보이는 장치: \(seen.joined(separator: ", "))")
}

deviceName = device.localizedName
let session = AVCaptureSession()
do {
  let input = try AVCaptureDeviceInput(device: device)
  guard session.canAddInput(input) else { fail(5, "캡처 입력을 붙일 수 없음") }
  session.addInput(input)
} catch {
  let ns = error as NSError
  let status = AVCaptureDevice.authorizationStatus(for: .video)
  if ns.code == AVError.applicationIsNotAuthorizedToUseDevice.rawValue || status != .authorized {
    fail(4, "macOS 카메라 권한이 없음(상태 \(status.rawValue), 오류 \(ns.code)) — \(appForPermission()) 에 시스템 설정 > 개인정보 보호 및 보안 > 카메라 를 허용")
  }
  fail(5, "캡처 입력 실패(\(ns.code)): \(error.localizedDescription)")
}
let output = AVCaptureVideoDataOutput()
output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
output.alwaysDiscardsLateVideoFrames = true
let sink = Sink()
output.setSampleBufferDelegate(sink, queue: DispatchQueue(label: "sinclair.ios.screen"))
guard session.canAddOutput(output) else { fail(5, "캡처 출력을 붙일 수 없음") }
session.addOutput(output)
session.startRunning()
debug("장치 \(device.localizedName) · 세션 실행 \(session.isRunning)")

// 표준 입력이 닫히면(호스트가 끝냄) 정리하고 끝낸다. 표준 출력이 끊기면(SIGPIPE) 그대로 끝난다
DispatchQueue.global().async {
  while FileHandle.standardInput.availableData.count > 0 {}
  session.stopRunning()
  exit(0)
}
signal(SIGTERM) { _ in exit(0) }
RunLoop.main.run()
