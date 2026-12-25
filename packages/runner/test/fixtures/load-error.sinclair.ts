// 불러오다 실패하는 파일: 앞서 등록한 테스트도 돌리지 않는다(파일이 온전하지 않다)
import { test } from '../../src/index.ts';

test('등록은 됐지만 돌면 안 됨', async () => {});
throw new Error('설정 파일이 없음');
