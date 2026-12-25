// UI 테스트 번들의 호스트 앱. 러너는 RunnerUITests 의 testRun 안에서 돌고, 이 앱은 시스템 알림창 확인용 버튼 하나만 갖는다
// (engine-mobile/test/ios-alert.device.test.ts): 알림 권한 요청 창은 springboard 가 띄우고, 답하지 않고 앱을 종료하면 기기 설정을 바꾸지 않고 다시 띄울 수 있다.
import AVFoundation
import SwiftUI
import UserNotifications

@main
struct RunnerApp: App {
  @State private var taps = 0
  @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)
  var body: some Scene {
    WindowGroup {
      VStack(spacing: 40) {
        Text("Sinclair Runner")
        Button("알림창 띄우기") { UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { _, _ in } }
        // 알림창은 화면 가운데에 뜬다: 덮이는 버튼과 눌린 횟수로 '가려진 탭' 을 확인한다
        Button("가려질 버튼") { taps += 1 }
        Text("눌림 \(taps)")
        // 권한 되돌리기 확인용(ios-permission.device.test.ts)
        Button("카메라 묻기") { AVCaptureDevice.requestAccess(for: .video) { _ in DispatchQueue.main.async { camera = AVCaptureDevice.authorizationStatus(for: .video) } } }
        Text(camera == .notDetermined ? "카메라 미정" : camera == .authorized ? "카메라 허용" : "카메라 거부")
        // 크래시 기록 확인용(ios-crash.device.test.ts)
        Button("앱 죽이기") { fatalError("일부러 죽음") }
      }
    }
  }
}
