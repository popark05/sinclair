// 변경 영향 탭에서 연 한 화면(spec 0010): 기대한 화면(탐색할 때)과 나온 화면(지금 앱)을 나란히 두고 다른 곳에 같은 번호를 붙인다. 아래에는 가는 길의 작은 화면과 멈춘 곳.
// 그림은 열 때만 받고 닫으면 놓는다. 그림을 남기지 못한 자리는 비워 두고 까닭을 말한다.
import { useEffect, useState } from 'react';
import { Stack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import type { ImpactedScreen, RecheckMark, ScreenGraph } from '@sinclair/protocol';
import type { GraphShotView, TestRunResultView } from '../../shared/studio-ipc.ts';
import { OutcomeIcon } from './activity.tsx';
import { markText, whyText } from './impact-model.ts';
import { urlOf } from './useMaps.ts';
import './impact-scenes.css';

/** 그림 하나: 주소, 남기지 않음(null), 읽지 못함('failed'). 없으면 아직 읽는 중 */
type Shot = { url: string } | null | 'failed';
type Scenes = NonNullable<TestRunResultView['scenes']>;
export interface SceneShots {
  /** 탐색할 때의 그림 */ expected: (screen: string) => Promise<GraphShotView | null>;
  /** 이 실행이 남긴 그림 */ actual: (attemptId: string, step: number) => Promise<GraphShotView | null>;
}

const isGone = (m: RecheckMark): boolean => m.on === 'expected';
const no = (m: RecheckMark, i: number) => <span className={`is-no ${isGone(m) ? 'is-gone' : 'is-new'}`}>{i + 1}</span>;

/** 그림들을 하나씩. 열쇠는 `e화면` 또는 `a스텝` */
function useSceneShots(shots: SceneShots, { stops, attemptId, at }: Scenes): ReadonlyMap<string, Shot> {
  const [got, setGot] = useState<ReadonlyMap<string, Shot>>(new Map());
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    // 멈춘 자리의 두 장부터
    const order = [at, ...stops.keys()].map((i) => stops[i]!);
    const wanted = new Map(order.flatMap(({ screen, step }) => [[`e${screen}`, () => shots.expected(screen)] as const, ...(step === undefined ? [] : [[`a${step}`, () => shots.actual(attemptId, step)] as const])]));
    setGot(new Map());
    void (async () => {
      for (const [key, ask] of wanted) {
        if (!alive) return;
        const shot = await ask().then((v): Shot => { if (!v || !alive) return null; const url = urlOf(v); urls.push(url); return { url }; }, (): Shot => 'failed');
        if (alive) setGot((m) => new Map(m).set(key, shot));
      }
    })();
    return () => { alive = false; for (const u of urls) URL.revokeObjectURL(u); };
  }, [shots, attemptId]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

export interface ImpactScenesProps {
  /** 이 줄의 화면 이름 */ name: string;
  result: Pick<TestRunResultView, 'recheck' | 'errorCode' | 'error'> & { scenes: Scenes };
  shots: SceneShots; graph: ScreenGraph; nameOf: (screen: string) => string;
  /** 바뀐 코드와 이어진 화면들 */ impacted: ReadonlyMap<string, ImpactedScreen>;
}
export function ImpactScenes({ name, result, shots, graph, nameOf, impacted }: ImpactScenesProps) {
  const { scenes, recheck } = result, { stops, at } = scenes, got = useSceneShots(shots, scenes);
  const [picked, setPicked] = useState(at), [hot, setHot] = useState<number>();
  const here = stops[picked] ?? stops[at]!, isHere = picked === at, marks = isHere ? scenes.marks : [], isPast = at < stops.length - 1;
  const why = whyText(result, impacted, nameOf), several = (graph.screens.find((s) => s.id === here.screen)?.titles?.length ?? 0) > 1;

  const picture = (on: RecheckMark['on'], title: string, sub: string, key: string | undefined, none: string) => {
    const shot = key === undefined ? null : got.get(key);
    return (
      <figure className="is-shot">
        <figcaption><Text type="label" display="block">{title}</Text><Text type="supporting" color="secondary" display="block">{sub}</Text></figcaption>
        <div className="is-frame">
          {shot && shot !== 'failed' ? (
            <>
              <img src={shot.url} alt={`${title}: ${nameOf(here.screen)}`} />
              {marks.map((m, i) => (m.on === on && m.box ? <div key={i} className={`is-box ${isGone(m) ? 'is-gone' : 'is-new'}`} data-hot={hot === i || undefined} style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}cqw`, width: `${m.box.width * 100}%`, height: `${m.box.height * 100}cqw` }}>{no(m, i)}</div> : null))}
            </>
          ) : <div className="is-empty"><Text type="supporting" color="secondary">{shot === undefined ? '사진을 불러오고 있어요' : shot === 'failed' ? '사진을 읽지 못했어요' : none}</Text></div>}
        </div>
      </figure>
    );
  };
  return (
    <li className="is" aria-label={`${name}: 화면으로 보기`}>
      <Stack direction="vertical" gap={4}>
        <div className="is-pair">
          {picture('expected', '기대한 화면', `탐색할 때의 ‘${nameOf(here.screen)}’`, `e${here.screen}`, '탐색할 때의 사진이 없어요')}
          {picture('actual', '나온 화면', isHere ? '지금 앱에서 마지막으로 본 모습' : picked < at ? '지금 앱에서 지나간 모습' : '지금 앱', here.step === undefined ? undefined : `a${here.step}`, picked > at ? '여기까지 못 갔어요' : picked === 0 && !isHere ? '앱을 켜고 바로 지나간 화면이라 사진을 남기지 않았어요' : '사진이 남지 않았어요')}
          <div className="is-side">
            {marks.length ? (
              <Stack direction="vertical" gap={1}>
                <Text type="label">{`다른 곳 ${marks.length}`}</Text>
                <ol className="is-list" aria-label="다른 곳">{marks.map((m, i) => <li key={i} onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(undefined)}>{no(m, i)}<Text>{markText(m)}</Text></li>)}</ol>
              </Stack>
            ) : null}
            {why && isHere ? <div className="is-why"><Text weight="semibold">{why.title}</Text>{why.lines.map((l) => <Text key={l} type="supporting" color="secondary">{l}</Text>)}</div> : null}
            {isHere ? null : <Text type="supporting" color="secondary">{picked > at ? '가는 길에서 먼저 멈춰서, 이 화면이 그대로인지는 아직 몰라요' : '지나간 화면은 다른 곳을 짚지 않아요. 다음 화면으로 넘어가는 것만 확인했어요'}</Text>}
            {several ? <Text type="supporting" color="secondary">여러 내용을 번갈아 보여 주는 화면이에요. 사진의 내용은 달라도 괜찮아요</Text> : null}
            {marks.length && !recheck?.why ? <Text type="supporting" color="secondary">시각이나 가격 같은 숫자는 달라도 다른 곳으로 세지 않아요</Text> : null}
          </div>
        </div>
        {stops.length > 1 ? (
          <Stack direction="vertical" gap={2}>
            <Text type="label">{isPast ? '가는 길과 멈춘 곳' : '가는 길'}</Text>
            <ol className="is-way" aria-label="가는 길">
              {stops.map((s, i) => {
                const state = i < at ? 'ok' as const : i > at ? 'none' as const : isPast ? 'fail' as const : recheck?.verdict === 'same' ? 'ok' as const : 'blocked' as const;
                // 이 실행이 남긴 사진. 없는 자리(앱을 켜고 처음 본 화면, 못 간 화면)만 탐색할 때의 것으로 채우고 그렇다고 적는다
                const own = s.step === undefined ? null : got.get(`a${s.step}`), shot = own === null ? got.get(`e${s.screen}`) : own, isOld = own === null && !!shot && shot !== 'failed';
                return (
                  <li key={i}>
                    <button type="button" className="is-stop" aria-pressed={i === picked} data-unseen={i > at || undefined} onClick={() => setPicked(i)}>
                      <span className="is-thumb">{shot && shot !== 'failed' ? <img src={shot.url} alt="" /> : <OutcomeIcon outcome="none" />}</span>
                      <Stack direction="horizontal" gap={1} vAlign="center"><OutcomeIcon outcome={state} /><Text type="supporting">{i === at && isPast ? '여기서 멈춤' : i > at ? '못 감' : i === at ? '도착' : '지나감'}</Text></Stack>
                      {isOld ? <Text type="supporting" color="secondary">탐색할 때 사진</Text> : null}
                      <Text type="supporting" color="secondary" maxLines={2}>{nameOf(s.screen)}</Text>
                    </button>
                    {i < stops.length - 1 ? <span className="is-go"><Text type="supporting" color="secondary" maxLines={3}>{s.press ? `‘${s.press}’` : ''}</Text><Text type="supporting" color="secondary" aria-hidden>→</Text></span> : null}
                  </li>
                );
              })}
            </ol>
          </Stack>
        ) : null}
      </Stack>
    </li>
  );
}
