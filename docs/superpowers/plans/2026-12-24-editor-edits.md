# 편집(Edit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 되돌릴 수 있는 변경이 모두 `editor.edits`를 거치게 해서, 확정한 편집 하나가 항상 되돌리기 한 단계이자 History 한 줄이 되게 한다.

**Architecture:** SDK(`fast-mesh-wasm/editor`)에 `Edits`를 새로 두고, 단계를 열고 닫는 코드를 이 한 파일로 모은다. `CommandRunner`와 끌어서 바꾸는 입력(스트로크, 기즈모, 숫자 칸, 변형 드래그)이 모두 `edits.begin()`으로 연다. Worker의 답을 기다리는 일은 `SceneStore`가 알려 준다.

**Tech Stack:** TypeScript 7.0.2, vitest 5, pnpm 12.11.2(`%LOCALAPPDATA%\pnpm\pnpm.cmd`), React 19, three 0.187, 실제 WASM 엔진과 `node:worker_threads`.

**Spec:** `docs/superpowers/specs/2026-12-24-editor-concept-design.md` (이하 "설계"). 이 계획의 절 번호는 모두 설계의 절이다.

**진행 방식:** 사용자가 전 과정을 맡겼다. 작업 1~10은 서로의 인터페이스에 기대므로 한 사람이 차례로 하고, 작업 11~14는 파일이 겹치지 않으므로 나눠서 한다. 푸시와 PR은 하지 않는다. 브랜치 `refactor/editor-edits`에 작업마다 커밋한다.

## Global Constraints

- `fast-mesh-wasm/editor`는 React, DOM, three, wasm 연결 코드를 import하지 않는다.
- 배포된 npm API(0.8.0)는 깨지 않는다. `SceneStore`에는 더하기만 한다. `fast-mesh-wasm/editor`는 배포된 적이 없어 바꿔도 된다.
- `editor-core/editor.ts` ≤ 140줄, `editor-core/commands/` 파일 ≤ 250줄. 층 규칙은 `test/architecture-boundaries.test.ts`가 지킨다.
- 설정·프로젝트 파일 형식, `data-*` 속성, `test-hook`이 돌려주는 모양은 그대로다.
- 기다릴 것이 없으면 `begin`, `runSync`, `whenIdle`, `undo`는 같은 호출 안에서 바로 일한다.
- History 이름은 설계 7절의 표에 적힌 영어 문구를 그대로 쓴다.
- 브러시 계산, 점 찍는 간격, 단축키, 버튼 자리는 바꾸지 않는다.
- 저장소, 커밋, 코드, 문서에 참고 앱의 이름을 쓰지 않는다. 커밋은 `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`으로 끝낸다.
- 되돌리기 개수나 History를 보는 테스트는 실제 엔진으로 한다. 가짜 store로 하지 않는다.

## Review Focus

설계가 암시하지만 따로 테스트를 적지 않으면 놓치기 쉬운 것. 괄호는 테스트가 들어갈 작업이다.

1. 느린 Worker에서 Ctrl+Z를 연달아 누르거나 Ctrl+Z 직후 Ctrl+Y를 누른다. 누른 만큼 적용되고 History와 엔진이 맞아야 한다 (작업 1, 3).
2. 드래그나 스트로크 도중 그 메시가 사라지거나 Worker가 다시 시작된다. 편집이 끝난 것으로 정리되고 다음 편집이 열려야 한다 (작업 1, 2).
3. 숫자 칸을 문지르다가 포인터를 빼앗기거나 선택이 바뀐다. 편집이 열린 채 남지 않아야 한다 (작업 9).
4. 화면이 사라졌다가 다시 그려진다(React StrictMode의 두 번 붙이기 포함). 열린 편집이 남지 않아야 한다 (작업 7, 8, 9).
5. 움직이지 않고 눌렀다 뗀다(기즈모, Grab, 조절점, 숫자 칸). History에 줄이 생기지 않아야 한다 (작업 7~10).

## File Structure

| 파일 | 맡는 일 |
|---|---|
| `packages/fast-mesh-wasm/src/editor/edits.ts` (새로) | `StepHost`, `Edits`, `Edit`. 단계를 열고 닫는 유일한 곳, 기다리는 순서 |
| `packages/fast-mesh-wasm/src/editor/command-runner.ts` | 바쁨, 중단, 오류. 편집은 `Edits`로 연다 |
| `packages/fast-mesh-wasm/src/editor/editor-core.ts` | `edits`를 만들고 `undo`/`redo`를 `whenIdle`로 부른다 |
| `packages/fast-mesh-wasm/src/store/{store,host}.ts`, `src/worker/client.ts` | 답을 기다리는 단계가 있는지(`stepPending`), 그 답(`settleStep`) |
| `examples/showcase/src/editor-core/history-stack.ts` | 확정 알림으로만 줄을 만들고, 취소 뒤 남은 줄을 지운다 |
| `examples/showcase/src/viewport/ux/gizmo-edit.ts` (새로) | 기즈모에 넘기는 얇은 객체. `drag()`가 편집을 열고 닫는다 |
| `examples/showcase/test/edits/*.test.ts` (새로) | 1절의 두 표를 줄마다, 실제 Worker로 |
| `examples/showcase/test/helpers/worker-editor.ts` (새로) | Worker 엔진에 연결한 에디터와 `counts()` |

---

### Task 1: `SceneStore`가 답을 기다리는지 알려 준다

**Files:** Modify `packages/fast-mesh-wasm/src/{store/store.ts,store/host.ts,worker/client.ts}`. Test: `packages/fast-mesh-wasm/test/store-step-pending.test.ts`.

**Interfaces — Produces:**
- `SceneStore.stepPending: boolean` (getter). 확정, 취소, 실행 취소, 다시 실행 중 Worker가 아직 답하지 않은 것이 있으면 `true`. 로컬 엔진에서는 항상 `false`.
- `SceneStore.settleStep(): Promise<void>`. 지금의 뜻에 더해 취소, 실행 취소, 다시 실행의 답도 기다린다. 끝났을 때 `getSnapshot().redoCount`는 새 값이다.
- `SceneStore.restart()`는 열려 있던 단계를 잊고 `{ type: "clear" }`를 알린다.

- [x] **Step 1:** 실패하는 테스트. Worker store에서 `cancelStep()` 직후 `stepPending === true`이고 `await settleStep()` 뒤 `false`이며 `redoCount`가 0이 된다. `undo()`, `redo()`, `endStep()`도 같다. 로컬 store에서는 네 경우 모두 `false`다. 단계를 연 채 `restart()`한 뒤 `beginStep`/변경/`endStep`을 하면 `commit`이 한 번 온다. `dispose()`와 `clearHistory()`가 기다리던 `settleStep()`을 끝낸다.
- [x] **Step 2:** `npx vitest run test/store-step-pending.test.ts` → FAIL (`stepPending` 없음).
- [x] **Step 3:** 구현. Worker 쪽은 마지막 요청 번호와 적용된 번호를 읽는 내부 함수로 비교한다. 공개 `WorkerScene`에는 더하지 않는다.
- [x] **Step 4:** 새 테스트와 `store-history`, `worker-step-nesting`, `worker-client`가 통과한다. 커밋 `feat(store): report unanswered history steps`.

### Task 2: `Edits`와 `Edit`

**Files:** Create `packages/fast-mesh-wasm/src/editor/edits.ts`. Modify `src/editor/index.ts`. Test: `packages/fast-mesh-wasm/test/editor-edits.test.ts`(가짜 엔진), `test/editor-edits-worker.test.ts`(실제 Worker).

**Interfaces — Consumes:** Task 1의 `stepPending`, `settleStep`. **Produces:** 설계 6.2절의 `EditOptions`, `Edit`, `Edits` 그대로에 더해

```ts
interface StepHost {               // command-runner.ts에서 옮겨 온다
  beginStep(meta?: HistoryStepMeta): void;
  endStep(): boolean | void;
  cancelStep(): void;
  recordEntry(entry: HistoryEntry): void;
  onHistory?(listener: (event: { readonly type: string }) => void): () => void;
  readonly stepPending?: boolean;
  settleStep?(): Promise<void> | void;
}
interface EditsOptions { readonly host: StepHost; readonly lifetime?: AbortSignal; readonly onAfterCancel?: () => void }
class Edits { constructor(options: EditsOptions); /* 6.2절 */ dispose(): void }
```

정한 것: `ready`는 기다리는 동안만 약속이고 그 밖에는 `null`. `onEnd`는 나중에 등록한 것부터 부르고, 이미 끝난 편집에 등록하면 바로 부른다. `recordEntry`를 기다리는 편집에 부르면 오류를 던지고, 끝난 편집에 부르면 무시한다. `whenIdle`로 미룬 일 안에서 여는 편집은 뒤에 기다리는 편집보다 먼저 바로 열린다. 그 일이 편집을 연 채 돌아오면 취소하고 오류를 알린다. `endStep`이 `STEP_NOT_OPEN`을 던지면 엔진이 단계를 버린 것으로 보고 취소로 끝낸다.

- [x] **Step 1:** 실패하는 테스트. 6.3절 표의 `begin`과 `whenIdle` 칸마다 하나씩, 반영 중 세 번 연달아, 기다리는 동안 `commit`/`cancel`/`signal`, 미룬 일과 기다리는 편집의 순서, 앞의 것이 실패, `onEnd` 한 번씩, `after` 실패는 취소, 엔진이 먼저 버림(`clear`, `cancel`, `undo` 알림), `dispose`, 엔진이 답하기 전의 `whenIdle`은 답 뒤에 실행.
- [x] **Step 2:** 실행 → FAIL.
- [x] **Step 3:** 구현.
- [x] **Step 4:** 실제 Worker로 무작위 60개 × 8번: 끝난 뒤 `undoCount`와 확정·취소 기록으로 계산한 값이 같다(1분 안에 끝나는 크기). PASS. 커밋 `feat(editor): Edits, one place that opens and closes steps`.

### Task 3: `CommandRunner`와 에디터가 `Edits`를 쓴다

**Files:** Modify `src/editor/{command-runner,editor-core,index}.ts`, showcase `editor-core/{editor,history-stack,index}.ts`, `editor-core/state/editor-view.ts`. Test: `test/editor-command-runner.test.ts`, `test/editor-core.test.ts`, showcase `test/edits/history-sync.test.ts`, `test/helpers/worker-editor.ts`.

**Interfaces — Produces:**
- `CommandRunnerOptions { edits: Edits; lifetime?; onError? }`. `BaseEditorCoreOptions.onAfterCancel?: () => void`. `BaseEditorCore.edits: Edits`, `EditorCore.edits: Edits`.
- 반영 중의 `run`은 `busy`가 되어 기다리고, `runSync`는 미뤄지고 `undefined`를 돌려준다. 열려 있거나 기다리는 편집이 있으면 둘 다 무시한다(`reentrant: "throw"`면 던진다). `recordHistory: false`는 편집을 보지 않는다.
- 기다렸다가 시작한 실행이 `UNKNOWN_MESH`로 실패하면 조용히 취소한다.
- `EditorView.trimHistoryRedo(count: number): void`: 커서 뒤의 줄을 `count`개만 남긴다.
- `createWorkerEditor(): Promise<{ editor, store, scene, counts(): { undo, redo, rows: string[], cursor }, settle(): Promise<void>, dispose() }>`

- [x] **Step 1:** 실패하는 테스트. 6.3절 표의 `run`, `runSync`, 읽기 전용, 실행 취소 칸. Worker 에디터에서 이름 바꾸고 바로 `editor.undo()` → `counts()`가 `undo 0, cursor 0`; 실행 취소 → 메시를 건드린 편집 취소 → 남은 줄이 `redoCount`와 같다; `undo()` 직후 `redo()` → 제자리; `undo()` 두 번 연속 → 두 단계.
- [x] **Step 2:** 실행 → FAIL.
- [x] **Step 3:** 구현. 스트로크를 옮기기 전까지 `undo`/`redo`는 `pointer.afterStroke`도 함께 본다(작업 7에서 뺀다).
- [x] **Step 4:** SDK와 쇼케이스 테스트 전체 PASS. `runner.run`을 쓰는 코드는 고치지 않았다. 커밋 `refactor(editor): commands open their step through Edits`.

### Task 4: 새 길로만 바꾸는지 지키는 정적 테스트

**Files:** Create `examples/showcase/test/edit-boundaries.test.ts`.

- [x] **Step 1:** 설계 11절의 세 규칙. (가) `src/`에서 `beginStep|endStep|cancelStep|setPendingHistoryLabel` 호출 금지, `pushHistoryStep`은 `history-stack.ts`만. (나) `addGroup|removeGroup|setGroup…|rename|setLocked`에 해당하는 `EditorDocument`의 바꾸는 함수는 `editor-core/commands/`만. (다) 엔진을 바꾸는 36개 함수(11절의 이름)를 `store|scene|modeling|…`에 부르는 파일의 목록 `ENGINE_CALLERS`. 아직 옮기지 않은 파일은 `NOT_YET` 목록에 둔다. 목록에 있는데 더는 부르지 않는 파일도 실패한다.
- [x] **Step 2:** 실행 → PASS. 규칙을 어기는 줄을 잠깐 넣어 실패하는지 확인하고 되돌린다. 커밋 `test(showcase): only Edits opens steps`.

### Task 5: 열린 단계 안에서도 점을 나눠 처리한다 (`#inSteps`, 따로 떼어 낼 수 있는 커밋)

**Files:** Modify `packages/fast-mesh-wasm/src/worker/engine.ts`. Test: `packages/fast-mesh-wasm/test/worker-stroke-chunks.test.ts`. 측정은 새 스크립트를 만들지 않고 `scripts/sculpt-frames.mjs`를 새 화면에서 돌게 고쳐서 한다. 실패한 목록만 되돌리려면 엔진에 열린 단계의 일부만 되돌리는 함수가 필요하다: `Scene::mark_step`, `Scene::cancel_step_to_mark`(Rust), `openStep(scene)`(TS, 엔진 전용).

- [x] **Step 1:** 실패하는 테스트. 단계를 연 채 연산 8개짜리 `repair` 목록을 보내면 `onChunk`의 `repairOp`가 8번 온다. 그 목록의 5번째가 실패하면 약속은 거절되고, 앞서 보낸 목록에서 칠한 것은 남으며, 이어서 `endStep()`하면 한 단계로 확정된다. 실패한 목록 자신이 바꾼 것은 남지 않는다(목록 호출과 같은 뜻).
- [x] **Step 2:** 실행 → FAIL(1번).
- [x] **Step 3:** 구현. 단계가 열려 있을 때는 새 단계를 여닫거나 `cancelStep()`하지 않는다.
- [x] **Step 4:** PASS. `sculpt-frames.mjs`로 2초에 400번 이상, 가장 긴 멈춤 100ms 이하(결과: 424·433번, 62·66ms). 커밋 `fix(worker): keep yielding between dabs while a step is open`.

### Task 6: 바꾸기 전의 스트로크를 기록한다

**Files:** Create `examples/showcase/test/helpers/stroke-script.tsx`, `test/stroke-ops.test.tsx`, `test/fixtures/strokes/*.txt`(상황마다 한 파일, 바뀐 줄이 눈에 보인다).

**Interfaces — Produces:** `recordStroke(script, { dabMs }): Promise<string[]>`. 실제 엔진(`serveEngine`)을 같은 프로세스에서 돌리고 점 하나에 `dabMs`가 걸리는 가짜 시계 위에서 `SculptLayer`, `MaskLayer`에 포인터 움직임을 넣어, 엔진에 보낸 연산을 순서대로 글자로 돌려준다. 단계를 여닫는 호출은 기록에서 뺀다(작업 7이 일부러 바꾼다).

- [x] **Step 1:** 브러시 12개와 마스크, 누르고 있기, Alt+클릭, Ctrl+휠, 도중에 끊기, 대칭, 메시 사이 이동, 느린 엔진, 실시간 분할, 끝 리메시, dyntopo를 바꾸기 전 코드로 기록해 `fixtures/strokes/`에 저장한다(29개).
- [x] **Step 2:** 두 번 돌려 같은 기록이 나온다. 간격 상수를 잠깐 바꾸면 실패하는 것을 확인하고 되돌린다. 커밋 `test(showcase): record what every brush sends`.

### Task 7: 스트로크

**Files:** Modify `features/sculpt/ux/{sculpt-stroke,use-sculpt-stroke}.ts`, `viewport/ux/{viewport-runtime,view}.ts`, SDK `pointer-router.ts`, `editor-core.ts`, `features/inspect/ux/{use-inspect-maps,use-object-info}.ts`. Test: `test/edits/stroke.test.tsx`, 기존 `sculpt-stroke`, `after-stroke`(지움), `pointer-router-stage4`.

- `new SculptStroke(brush, apply, { blocked?, signal? })`: `StrokeSteps`가 없어진다. `done`은 보낸 일이 모두 끝나면 끝나고, 하나도 반영되지 않았으면 거절된다. `signal`(편집의 것)이 끊기면 더 보내지 않는다.
- 큰 계산을 미루던 두 곳은 `features/inspect/ux/when-still.ts`의 규칙 하나를 함께 쓴다.
- 이름은 지금과 같다: `Sculpt · ${Op} (${Dyntopo|Split|Vertex})`, `detail`은 메시 이름. 메시를 잡은 순간의 값으로 정한다.
- `PointerRouter`와 `ViewportRuntime`에서 `stroking`, `strokeLanding`, `setStroking`, `afterStroke`를 지운다.

- [x] **Step 1:** 실패하는 테스트(`recordStroke`의 느린 엔진 위에서). 스트로크 두 번을 연달아(앞의 것이 반영 중일 때) 그리면 단계 2개, 줄 2개. 스트로크 도중 `removeMesh`는 무시된다. 명령이 도는 동안 누르면 연산이 0개. 도구를 떠나도 칠한 만큼 한 단계. Grab을 눌렀다 그냥 떼면 줄이 없다. 반영 중에 짧게 찍고 떼도 그 점이 반영된다.
- [x] **Step 2:** 실행 → FAIL.
- [x] **Step 3:** 구현. `captureRestSizes`, `captureStrokeState`도 편집이 열린 뒤에 보낸다.
- [x] **Step 4:** PASS, `stroke-ops.test.tsx` 그대로 PASS. 100만 삼각형 423·428번, 65·69ms. 커밋 `refactor(sculpt): a stroke is an edit`.

### Task 8: 기즈모

**Files:** Create `viewport/ux/gizmo-edit.ts`. Modify `viewport/ux/use-gizmo.ts`. Test: `test/edits/gizmo.test.tsx`.

**Interfaces — Produces:** `editedDrags(scene: TransformControlsScene, begin: (mesh) => Edit | null): TransformControlsScene`. SDK의 `attachTransformControls`가 실제로 쓰는 네 함수(`placement`, `matrix4`, `drag`, `onChanges`)만 있으면 되도록 인자 타입을 넓히고 `TransformControlsScene`으로 이름 붙인다. 편집을 열 수 없으면 `drag()`는 `active: false`인 것을 돌려준다. 기다려야 하면 마지막 자세만 들고 있다가 `ready` 뒤에 보낸다. 손을 뗀 뒤 실패한 일은 `editor.view.showFailure(label, error)`로 알린다.

- [x] **Step 1:** 실패하는 테스트. 이동 → 줄 `Move` 1개, 회전 → `Rotate`, 크기 → `Scale`, 각각 단계 1개. 명령이 도는 동안 끌면 메시도 물체도 제자리. 크기를 끌다가 모드가 바뀌면 줄 0개. 누르고 그냥 떼면 줄 0개. 끄는 중 `editor.undo()`는 무시되고 드래그는 이어진다.
- [x] **Step 2~4:** FAIL → 구현 → PASS. 커밋 `refactor(viewport): gizmo drags are edits`.

### Task 9: Transform 숫자 칸

**Files:** Modify `shared/ui/{ScrubInput,LengthInput}.tsx`, `features/transform/ux/use-transform-fields.ts`, `features/transform/ui/TransformPanel.tsx`. Test: `test/edits/transform-fields.test.tsx`, 기존 `scrub-input` 테스트.

**Interfaces — Produces:** `ScrubInputProps.gesture?: { start(): boolean; end(completed: boolean): void }`(끊겼거나 사라졌으면 `false`). 아무도 쓰지 않게 된 `onCommit`은 없앤다. 주면 (가) 문지르기는 첫 변화에서 `start`, 끝나거나 끊기거나 사라질 때 `end`; (나) 타자와 방향키는 칸 안에만 남고 Enter나 떠날 때 값이 달라졌으면 `start` → `onChange` → `end`; Esc는 원래 값; (다) 미리 정한 값 단추도 `start` → `onChange` → `end`. `start`가 `false`면 값이 바뀌지 않는다. 주지 않으면 지금과 같다.

- [x] **Step 1:** 실패하는 테스트. 회전 칸 30번 움직임 → 단계 1, 줄 `Rotate` 1. `45` 입력 뒤 Enter → 단계 1, 중간값 4도는 적용되지 않는다. 입력 뒤 Esc → 단계 0. 눌렀다 나오기 → 단계 0이고 값이 그대로(1.23456789). 크기 문지르기 → 떼기 전에는 단계 0, 뗀 뒤 `Scale` 1. 문지르는 중 패널이 사라지거나 포인터를 빼앗기면 위치·회전은 확정, 크기는 0단계이며 `edits.current === null`. 명령이 도는 동안 문지르면 값 그대로.
- [x] **Step 2~4:** FAIL → 구현 → PASS. 커밋 `refactor(transform): one number, one edit`. 문지르는 동안 값은 시작할 때의 값에서 계산한다. 회전이 90도를 넘을 때 다른 두 축이 뒤집히던 것과, 엔진이 답하기 전에 잇달아 바꾼 값이 사라지던 것이 함께 없어졌다.

### Task 10: 변형 드래그

**Files:** Modify `features/sculpt/ux/use-deform-drags.ts`. Test: `test/edits/deform-drags.test.tsx`.

- [x] **Step 1:** 실패하는 테스트. FFD, ARAP, Kelvinlet 드래그 각각 단계 1, 줄 `FFD Drag`/`ARAP Drag`/`Kelvinlet Drag` 1. 도중에 끊기거나 계산이 실패하면 단계 0이고 `ffdLattice`/`arapHandles`가 누르기 전 값. 누르고 그냥 떼면 줄 0이고, ARAP 손잡이는 지금처럼 생긴다.
- [x] **Step 2~4:** FAIL → 구현 → PASS. 커밋 `refactor(sculpt): deform drags are edits`.

### Task 11: 면 선택, 변형 버튼, 조각 정리, 빠른 수리 (3단계 가)

**Files:** 7절 3단계 표의 `use-face-selection-actions.ts`, `ViewportSelectionBar.tsx`, `use-deform-panel.ts`, `sculpt-remesh.ts`, `MeshToolStrip.tsx`, `test-hook.ts`의 `runRepair`. Test: `test/edits/one-shot-select-sculpt.test.tsx`.

- [x] 표의 줄마다: 실제 엔진에서 단계 1, 줄 1(표의 이름), 되돌리면 처음, 중간에 실패시키면 단계 0. FAIL → `runner.run`으로 묶기 → PASS → `NOT_YET`에서 빼기 → 커밋.

### Task 12: 프린트 준비, 격자, 배치 찍기, Nudge, 자르기, 배열 (3단계 나)

**Files:** `print-prep-ops.ts`, `use-lattice.ts`, `use-placement-picks.ts`(와 부르는 쪽), `use-collision-rules.ts`, `segment-cut.ts`, `arrange.ts`, `multi-clone.ts`, `surface-path-actions.ts`. Test: `test/edits/one-shot-mesh-edit.test.tsx`.

- [x] Task 11과 같은 검사. 씨앗 분할은 세 번째 조각에서 실패시켜 메시 목록과 단계가 처음과 같은지 본다. 원본을 지우는 씨앗 분할은 단계 1, 줄 1.

### Task 13: 폴리라인, 점군, 도형·글자·부조 추가 (3단계 다)

**Files:** `polyline-actions.ts`, `polyline-list.ts`, `shared/domain/polyline-history.ts`, `use-point-cloud-ops.ts`, `use-create-primitive.ts`, `use-text-tool.ts`, `use-relief-tool.ts`. Test: `test/edits/one-shot-add.test.tsx`.

- [x] Task 11과 같은 검사. 폴리라인만 바뀌면 `Edit Polylines`, 메시가 생기면 `Tube`, `Extrude`.

### Task 14: 그룹, 잠금, 프로젝트 열기, `engine/ops` (3단계 라)

**Files:** `GroupsBar.tsx`, `use-named-groups.ts`, `SceneTreePanel.tsx`, `MeshEditor.tsx`, `editor-core/commands/scene/{groups,metadata,index}.ts`, `io/project.ts`, `use-project-file.ts`, `engine/ops/*`(`inOneStep` 7곳, `duplicateMesh`), `features/home/ui/MeshList.tsx`(지움), `mesh-list.ts`. Test: `test/edits/groups-project.test.tsx`.

- [x] 그룹 만들기·풀기·더하기·분석 그룹 만들기 뒤 `editor.undo()`로 처음 상태. `Remove Group Meshes`는 잠긴 메시도 지우고 단계 1. 메시 3개 잠그기 단계 1. 프로젝트를 연 뒤 `undoCount 0`, 줄 0, `editor.undo()` 뒤 배치 그대로. 편집이 열려 있으면 열지 않고 안내 문구 자리에 이유를 적는다. `engine/ops`에 단계를 여는 코드가 없다.

### Task 15: 옛 길을 지운다

- [x] `setPendingHistoryLabel`, `consumePendingHistoryLabel`과 관련 상태를 지운다. `NOT_YET`이 빈다. 이름 없는 확정이 남지 않아서 `describeOperation`도 지웠다. 편집을 거치지 않은 변경은 줄 이름이 `Edit`이 된다. 1절의 두 표를 줄마다 확인한다(아래). 전체 테스트, `tsc`, 빌드 PASS. 커밋.

1절의 표는 줄마다 이미 만든 테스트가 있어서 `problem-tables.test.tsx`를 따로 두지 않았다. 대신 `test/edits/session.test.tsx`가 여러 일을 한 에디터에서 이어서 하고, 일마다 단계와 줄이 맞는지, History의 아무 자리로나 갔다 올 수 있는지 본다.

| 표의 줄 | 확인하는 테스트(`test/edits/`) |
|---|---|
| 기즈모로 옮긴다 | `gizmo` |
| Kelvinlet, 면 지우기, Hollow와 Drain Hole, 점군에서 만들기, 실패한 빠른 수리, 숫자 30번 문지르기, 이름 바꾸고 바로 실행 취소, History의 처음으로 | `session` |
| 씨앗 분할하면서 원본을 지운다, 세 번째 조각에서 실패한다 | `one-shot-mesh-edit` |
| 스트로크 도중에 다른 메시를 지운다 | `session`, `stroke` |
| 명령이 도는 동안 브러시를 누른다, 스트로크 직후 바로 다시 누른다 | `stroke` |
| 저장한 프로젝트를 열고 실행 취소한다 | `groups-project` |

### Task 16: 실행 중 감시

**Files:** Create `editor-core/history-watch.ts`. Modify `app/testing/test-hook.ts`, `test/helpers/worker-editor.ts`. Test: `test/edits/history-watch.test.ts`.

**Interfaces — Produces:** `installHistoryWatch(editor: Editor, report?: (message: string) => void): () => void`. 기본 `report`는 `console.error`. 규칙은 설계 11절 "실행 중 감시" 그대로(줄 100개, 메모리로 버린 단계 예외).

- [x] 어긋나게 만든 경우 한 번 알리고, 정상 흐름과 예외 두 가지에서는 알리지 않는다. `test-hook`에서 켠다. 커밋.
  - 단계 수로는 안 보이는 것도 알린다: 편집을 거치지 않은 변경(줄 이름이 `Edit`).
  - 테스트 도우미의 `settle()`도 끝날 때마다 같은 비교를 한다.
  - 함께 고친 것: 되돌린 단계가 되돌리기 메모리보다 커서 다시 실행할 수 없으면 그 줄도 사라진다.

### Task 17: 전체 확인

- [x] `pnpm test`, `pnpm lint`, 쇼케이스 `tsc`와 빌드, `check:pkg`. 결과는 ToolBox 계획의 "마지막 검증"에 함께 적었다.
- [x] 브라우저 검사 `showcase-check`, `showcase-touch-check`, `showcase-mask-check`, `showcase-pages-check`, `browser-check`: 바꾸기 전 결과와 비교한다.
- [x] `sculpt-frames.mjs`: 작업 5 뒤의 값보다 나빠지지 않는다. 100만 삼각형에서 작업 7의 빌드와 번갈아 세 번씩: Inflate 432~437번(작업 7: 434~435번), 가장 늦은 점 43~48ms(44~46ms), Grab 110~111번(109~111번), 96~157ms(95~115ms). `--verify`도 통과한다.
- [x] 독립 검토(새 에이전트, 전체 diff)와 고치기. 그다음 ToolBox 계획(`2026-12-24-toolbox.md`)을 쓴다.
