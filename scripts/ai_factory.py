#!/usr/bin/env python3
"""Owner-gated Claude implementer + independent read-only Codex reviewer."""
import fnmatch, json, os, pathlib, subprocess, sys

R = pathlib.Path.cwd()
issue = json.loads(pathlib.Path(os.environ["ISSUE_PATH"]).read_text())
report_path = pathlib.Path(os.environ["REPORT_PATH"])
summary_path = pathlib.Path(os.environ["SUMMARY_PATH"])
review_path = report_path.parent / "codex-review.json"
# Paths the agent must not touch. Anything that runs as code during checks (lint/typecheck/npm ci)
# or in CI/build tooling is protected. Keep in sync with the PROTECTED check in
# .github/workflows/ai-factory.yml (job "publish"), which re-checks the patch independently.
PROTECTED = (".github/*", "CLAUDE.md", "AGENTS.md",
             "package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", ".npmrc",
             "eslint.config.js", "app.config.js", "babel.config.js", "metro.config.js",
             "tailwind.config.js", "fingerprint.config.js",
             "scripts/*", ".eas/*", "desktop/*", "server/package*.json",
             ".claude/*", ".git*", ".mcp.json", "app.json", "eas.json", "tsconfig.json", "vercel.json",
             ".easignore", "index.ts", "*.py", "*.sh")

def is_protected(p):
    while p.startswith("./"): p = p[2:]
    return any(fnmatch.fnmatchcase(p, pat) for pat in PROTECTED)
RULES = R / ".github/ai/engineering-rules.md"
SCHEMA = R / ".github/ai/review-schema.json"

def cmd(args, agent=None, timeout=850):
    allow = ("PATH", "HOME", "LANG", "LC_ALL", "TERM", "TMPDIR", "CI", "XDG_CONFIG_HOME")
    env = {k:os.environ[k] for k in allow if k in os.environ}
    env["CI"]="true"
    if agent == "claude": env["ANTHROPIC_API_KEY"]=os.environ["ANTHROPIC_API_KEY"]
    if agent == "codex": env["OPENAI_API_KEY"]=os.environ["OPENAI_API_KEY"]
    try:
        r = subprocess.run(args, cwd=R, env=env, text=True, capture_output=True, timeout=timeout)
        print(args[0], "exit", r.returncode, (r.stdout+"\n"+r.stderr)[-2500:], flush=True)
        return r
    except subprocess.TimeoutExpired:
        print(args[0], "timed out",flush=True)
        return None

def status():
    r=cmd(["git","status","--porcelain","--untracked-files=all"])
    if r is None or r.returncode: raise RuntimeError("git status unavailable")
    files=[]
    for line in r.stdout.splitlines():
        files += line[3:].strip('"').split(" -> ")
    for p in files:
        if is_protected(p):
            raise RuntimeError("AI modified protected file: "+p)
    return files

def claude(prompt):
    r=cmd(["claude","--bare","-p",prompt,
        "--model","sonnet","--append-system-prompt-file",str(RULES),
        "--allowedTools","Read,Edit,Write,Glob,Grep",
        "--permission-mode","dontAsk","--max-turns","28",
        "--max-budget-usd","4","--no-session-persistence"],"claude",1100)
    status()
    return r is not None and r.returncode==0

def checks():
    logs=[]
    for args in (["npm","ci","--no-audit","--no-fund"],
                 ["npm","run","lint"],["npm","run","typecheck"]):
        r=cmd(args,timeout=360)
        if r is None: return False, "\n".join(logs)+"\nTimeout: "+" ".join(args)
        logs.append(("PASS " if r.returncode==0 else "FAIL ")+" ".join(args)+"\n"+(r.stdout+r.stderr)[-1500:])
        if r.returncode: return False,"\n".join(logs)[-4500:]
    return True,"\n".join(logs)[-4500:]

def codex(title,body,logs):
    cmd(["git","add","-A"])
    prompt=("Review the STAGED changes (git diff --cached) independently for correctness, "
      "security, regressions, and real bugs. DO NOT modify files. "
      "Read-only review. Return schema JSON. Set changes_requested if any significant "
      "critical/high/medium defect. Maximum eight actionable findings. "
      "Issue title: "+title[:300]+"\nIssue body: "+body[:8000]+"\nCheck logs: "+logs[-3500:])
    r=cmd(["codex","exec","--ephemeral","--sandbox","read-only",
      "--output-schema",str(SCHEMA),"--output-last-message",str(review_path),
      prompt],"codex",850)
    if r is None or r.returncode: raise RuntimeError("Codex review failed")
    data=json.loads(review_path.read_text())
    if data.get("status") not in ("pass","changes_requested") or not isinstance(data.get("findings"),list):
        raise RuntimeError("Invalid Codex review")
    return data

def main():
    if issue.get("author",{}).get("login") != "Itokichi0000":
        raise RuntimeError("Only owner-created issues allowed")
    title=str(issue.get("title") or "")
    body=str(issue.get("body") or "")
    if not title or len(body)>12000: raise RuntimeError("Invalid issue")
    if not os.environ.get("ANTHROPIC_API_KEY") or not os.environ.get("OPENAI_API_KEY"):
        raise RuntimeError("Two API keys required")
    good=claude("Implement this approved GitHub Issue as working-tree edits. "
      "Follow existing CLAUDE.md product specs but do not request intermediate human approval. "
      "Do not edit protected files, commit, push, deploy, or sign/send transactions. "
      "Issue title: "+title+"\nIssue description: "+body)
    review={"status":"changes_requested","summary":"Review was not completed","findings":[]}
    ok=False; logs="Not run"; rounds=0
    if status():
        for i in range(3):
            rounds=i+1
            ok,logs=checks()
            try:
                review=codex(title,body,logs)
            except Exception as ex:
                review={"status":"changes_requested","summary":"Codex review error: "+str(ex),"findings":[]}
            if good and ok and review["status"]=="pass": break
            if i<2:
                good=claude("Fix actual issues for this implementation; keep edits narrow, no protected files. "
                  "Independent review: "+json.dumps(review,ensure_ascii=False)[-7500:]
                  +"\nTests: "+logs[-4000:])
    draft=not (bool(status()) and good and ok and review["status"]=="pass")
    report_path.write_text(json.dumps({"draft":draft,"claude_ok":good,"tests_ok":ok,
        "review":review,"cycles":rounds},ensure_ascii=False,indent=2))
    summary=("## "+("Draft — requires investigation" if draft else "Ready for human review")
      +"\n\nIssue #"+str(issue["number"])+": "+title
      +"\n\n- Claude: "+str(good)+"\n- Tests: "+str(ok)
      +"\n- Codex status: "+review["status"]+"\n- Cycles: "+str(rounds)
      +"\n- Merge/deploy: requires owner approval\n\n### Codex summary\n"
      +str(review.get("summary",""))[:2500]+"\n\n### Findings\n"
      +json.dumps(review.get("findings",[]),ensure_ascii=False,indent=2)[:5000]
      +"\n\n### Checks\n~~~\n"+logs[-3000:]+"\n~~~\n")
    summary_path.write_text(summary)

if __name__=="__main__":
    main()
