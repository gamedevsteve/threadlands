#!/bin/zsh
# Screenshot a council, with a thread in it.
#
#   tools/shot-council.sh <out.png> ['<js to run first>']
#
# Like tools/shot.sh, but it writes a made-up councils.json into the scratch
# realm first, so the thread, the proposal and the flag on the road can all be
# looked at without a real council having happened. The real realm is only ever
# read. Nothing is woken and nothing is spent.
set -e
out=${1:?usage: tools/shot-council.sh out.png [js]}
cd "${0:A:h}/.."
scratch=$(mktemp -d /tmp/tl-council.XXXXXX)
mkdir -p "$scratch/realm"
real=~/Library/Application\ Support/threadlands/realm
cp "$real"/*.json "$real"/avatar.png "$scratch/realm/" 2>/dev/null || true

python3 - "$scratch/realm" <<'PY'
import json, os, sys, time
realm_dir = sys.argv[1]
realm = json.load(open(os.path.join(realm_dir, "realm.json")))
colony = next(s for s in realm["settlements"] if s.get("colonyOf"))
now = int(time.time() * 1000)

def post(i, frm, sid, text, **kw):
    return {
        "id": f"p{i}", "at": now - (9 - i) * 600000, "from": frm, "settlementId": sid,
        "text": text, "asksSettler": kw.get("asks", False),
        "proposal": kw.get("proposal"), "deliveredTo": kw.get("to", []),
    }

founder = colony["colonyOf"]
me, them = colony["id"], founder
posts = [
    post(1, "mayor", me, "The blog renderer needs the heading-slug helper that lives in `src/utils/slug.ts`. "
                         "I can't import across the wall and I don't want a second implementation that drifts "
                         "from yours. Can it move into the package I'm building, and HM Core consume it from "
                         "there?", to=[them]),
    post(2, "governor", them, "Not as it stands. `slug.ts` is used by the sitemap builder and the redirect map "
                              "as well as headings, and those two depend on the legacy behaviour where a "
                              "trailing hyphen is kept. If you take it wholesale you inherit a bug I can't "
                              "remove without breaking published URLs.", to=[me]),
    post(3, "mayor", me, "Then let me take the heading path only — `headingSlug`, with the trailing hyphen "
                         "trimmed — and leave `slug.ts` where it is. HM Core keeps its legacy function; the "
                         "package exports the clean one, and nothing you publish moves.", to=[them]),
    post(4, "governor", them, "That works. Name it `headingSlug` and keep it pure — no config object, no "
                              "options bag. I'll call it from the renderer and leave the sitemap alone.", to=[me]),
    post(5, "mayor", me, "", proposal={
        "summary": "**Add `headingSlug` to the blogs package, and call it from HM Core's renderer.**\n\n"
                   "- The package exports `headingSlug(text: string): string` — lower-cased, "
                   "non-alphanumerics collapsed to single hyphens, trailing hyphen trimmed. Pure, no options.\n"
                   "- HM Core's `renderPost` imports it in place of the inline slug call.\n"
                   "- `src/utils/slug.ts` is untouched: the sitemap and the redirect map keep the legacy "
                   "behaviour, so no published URL changes.\n\n"
                   "Two repos, one change each. Neither of us starts until you say so.",
        "state": "waiting", "decidedAt": None, "note": None}),
]
councils = {"councils": [{
    "colonyId": me, "founderId": founder, "posts": posts,
    "paused": {"reason": "proposal", "at": now, "postId": "p5"},
    "createdAt": now - 6000000,
}]}
json.dump(councils, open(os.path.join(realm_dir, "councils.json"), "w"), indent=2)
PY

npm run build >/dev/null 2>&1
THREADLANDS_DATA="$scratch" THREADLANDS_SHOT="${out:A}" THREADLANDS_SHOT_JS="${2:-}" \
  npx electron . 2>&1 | grep -E '^\[shot|\[renderer\].*[Ee]rror' || true
rm -rf "$scratch"
