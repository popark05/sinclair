// 헬퍼 APK 버전(상수만). 배포 스크립트(plain Node, 타입 스트리핑만)가 runner-agent helper-apk.ts 를 거쳐 이것만 import 한다 —
// device-layer 전체(index.ts)는 변환 문법(파라미터 프로퍼티)이 있어 거기서 불러오지 못한다(apps/studio/test/dist-scripts-load.test.ts).
export const HELPER_VERSION = '0.2.0';
