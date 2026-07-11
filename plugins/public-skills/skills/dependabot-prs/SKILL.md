---
name: dependabot-prs
description: >
  Triage and resolve the queue of PRs opened by Dependabot (or Renovate) in any repository:
  inventory → classify → security-first ordering → local verification of the merged state →
  merge, with special handling for majors (check if the dependency is even used before
  migrating). Use this whenever the user wants to work through bot-opened dependency PRs —
  e.g. "dependabotのPRに対応して", "dependabot PR を順番に処理して", "溜まった依存関係の
  PR を片付けて", "resolve the dependabot PRs", "renovate の PR をマージして" — even if
  they only say "依存関係のPRがたまってる" or ask "how should we handle these bot PRs?".
  This is for PR-queue processing via `gh`; for updating dependencies locally without
  existing PRs, use the library-update skill instead.
---

# Dependabot PR 対応

リポジトリに溜まった Dependabot/Renovate の PR を、安全な順序で・検証してから・最小の
rebase 回数で処理するワークフロー。どのリポジトリでも使える。`gh` CLI が前提。

大原則: **PR は「提案」であって「正解」ではない。** 特にメジャー更新は、移行するのが
正しいとは限らない（未使用なら削除、プロジェクト方針で据え置きなら放置が正しい）。

## Phase 0 — 棚卸し

まず全体像を 1 枚にする。ここを飛ばして 1 件ずつ開くと、重複や供給関係を見逃す。

```bash
gh pr list --author "app/dependabot" --state open \
  --json number,title,createdAt,labels,mergeable,mergeStateStatus,statusCheckRollup --limit 50
```

(Renovate なら `--author "app/renovate"`。`mergeable` が `UNKNOWN` なのは GitHub の遅延
計算 — 後で個別に再取得すれば埋まる。)

同時に**プロジェクト方針を確認**する: CLAUDE.md / CONTRIBUTING / doc 類に「意図的に
バージョン固定している依存」の記述がないか探す。あるなら該当 PR は触らない対象として
最初から分離する（勝手にマージすると既知の回帰を踏む）。

## Phase 1 — 分類と順序決め

以下の分類で表を作り、ユーザーに提示して進め方の合意を取る。**マージ実行には明示的な
承認が要る** — 「検証がパスしたら都度確認なしでマージしてよいか」を最初に一括で聞いて
おくと、以降スムーズに進む（メジャーと問題発生時は必ず報告して止まる、を条件に付ける）。

| 優先 | 分類 | 見分け方 |
|---|---|---|
| 1 | セキュリティ | PR 本文に advisory/CVE への言及。「bump X **and** Y」型（推移的依存+祖先の同時更新）が典型 |
| 2 | 別エコシステム | pip/uv, GitHub Actions, Docker 等。lockfile が独立なので npm 系と並行処理できる |
| 3 | minor/patch（グループ） | 「bump the X group with N updates」。件数は多いがリスクは低い |
| 4 | minor/patch（個別） | 単発の小粒更新 |
| 5 | **メジャー** | 1 件ずつ。着手前に Phase 3 の使用調査を必ず行う |
| — | 据え置き対象 | プロジェクト方針で固定中。オープンのまま放置 or `@dependabot ignore this major version` |

**重複・包含関係を先に見る。** 同じ推移的依存ツリー（例: wrangler 配下の undici と ws）を
複数 PR が触っているなら、最新のセキュリティ PR を先にマージすると他方の修正も lockfile に
含まれることが多い。マージ後に該当バージョンを lockfile から grep で確認し、含まれていれば
残りは Dependabot が自動クローズする（`@dependabot rebase` で促せる）。

**lockfile を触る PR 同士は直列、触らない PR は間に挟む。** 1 件マージするたびに他の
lockfile PR はコンフリクトする。rebase 待ちの間に Actions 系・別エコシステム系を処理すると
待ち時間が消える。

## Phase 2 — 1 件ずつの検証とマージ

**PR ブランチのベースは古いことが多い。検証は必ず「最新 default ブランチとマージした
結果」に対して行う** — PR 単体で CI が緑でも、その後にマージした他 PR との組み合わせは
未検証だから。

```bash
branch=$(gh pr view <N> --json headRefName -q .headRefName)
git fetch origin "$branch"
git checkout main && git pull --ff-only
git checkout -b verify/pr<N>
git merge --no-edit "origin/$branch"
```

その上でプロジェクトの検証コマンドを回す。何を回すかはリポジトリから検出する:
package.json の scripts（`check`/`test`/`lint`/`build`）、CI workflow が実行している
コマンド、CLAUDE.md の「コミット前に実行」節。ランタイム指定（.nvmrc 等）があれば先に
合わせる。**ビルドが検証に含まれないリポジトリでも、フレームワーク本体（next/react 等）の
更新時はビルドまで回す。**

パスしたらマージ（リポジトリの慣例のマージ方式に合わせる — 直近の履歴を見れば分かる）。
自分で作った follow-up PR は `gh pr checks <N>` で CI 完走を待ってから:

```bash
gh pr merge <N> --merge   # or --squash/--rebase per repo convention
```

検証ブランチは都度削除。全件完了後にローカルの残骸ブランチも掃除する。

### エコシステム別の追加チェック

- **GitHub Actions**: SHA ピン留めなら、新 SHA が公式タグと一致するか照合する
  （タグ偽装・タグ付け替え対策）:
  ```bash
  gh api repos/<owner>/<action>/git/ref/tags/<vX.Y.Z> -q '.object.sha'
  ```
  メジャー更新はランタイム要件（Node バージョン等）の変化も確認。
- **Python (uv/poetry)**: Dependabot は pyproject.toml の範囲だけ更新して lockfile を
  触らないことがある。マージ後に `uv lock --check`（poetry なら `poetry check --lock`）で
  staleness を確認し、stale なら lockfile 同期の follow-up PR を自分で作る。
  範囲の下限が既にロック済みバージョンと同じなら挙動変更なし＝低リスクと判断できる。
- **npm セキュリティ更新後**: `npm audit` を見る。0 になっていれば TODO 台帳等の
  「audit 精査」系の宿題も消せる可能性がある — 気づいたら報告する。

## Phase 3 — メジャー更新: 移行の前に「使っているか」を調べる

メジャー更新 PR に対応する前に、**その依存が本当に使われているかを必ず調査する**。
UI キット（shadcn 等）の雛形から入ったまま一度も使われていない依存は珍しくなく、
その場合はメジャー移行の工数がまるごと無駄になる。

```bash
grep -rn "from ['\"]<pkg>" <srcディレクトリ> --include="*.ts" --include="*.tsx" | grep -v node_modules
```

調査は import の**連鎖の先端**まで追う: import 元が生成されたラッパー（例:
`components/ui/chart.tsx`）だけなら、そのラッパー自体の利用箇所を調べる。バレル
（index.ts の再エクスポート）経由の利用も、エクスポート名で grep して確認する。

- **未使用** → 削除 PR を作る（依存 + ラッパー + バレルの再エクスポート行）。lockfile を
  更新し、検証一式を回す。マージすれば Dependabot が該当 PR を自動クローズする（反応が
  遅ければ理由をコメントして手動クローズ — manifest から消えた依存は再起票されない）。
- **使用中** → 通常のメジャー移行: リリースノート/移行ガイドを確認し、breaking changes の
  影響箇所を洗ってから対応。ここは必ずユーザーに報告してから着手する。
- **方針で据え置き** → 触らない。ユーザーが望めば `@dependabot ignore this major version`。

## Dependabot の癖（知らないと時間を溶かす）

- `@dependabot rebase` コメントで rebase を強制できる。反映まで数分かかる。
- **グループ PR は rebase 時に「作り直し」になることがある** — 旧 PR がクローズされ、
  新番号で再起票される（本文に superseded と出る）。旧番号を追い続けないこと。
- 依存が base ブランチ側で解決済みになった PR は自動クローズされる。促すには
  `@dependabot rebase`。
- `mergeable`/`mergeStateStatus` は遅延計算。`UNKNOWN` の間は待って再取得する:
  ```bash
  until s=$(gh pr view <N> --json mergeable,mergeStateStatus -q '"\(.mergeable) \(.mergeStateStatus)"') \
    && [[ "$s" != *UNKNOWN* ]]; do sleep 10; done; echo "$s"
  ```
- 隣接行を触る PR 同士（例: 同じ dependencies ブロックの隣り合う行）は片方のマージで
  もう片方が CONFLICTING になる。rebase を促して待つ。

## 完了報告

最後に必ず全体サマリを出す: マージした PR（検証内容つき）/ 自動クローズされた PR と
その理由 / 削除で対応した PR / 据え置きで残した PR / 自分で追加作成した follow-up PR /
副産物（audit 結果の改善等）/ 次回に残る宿題（同パターンの未使用依存など）。
