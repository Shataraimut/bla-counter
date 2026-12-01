## Summary

<!-- One paragraph: what changed and why. Link the issue if one exists. -->

## Type

- [ ] Bug fix
- [ ] New capability (adapter / cipher / container / recovery heuristic)
- [ ] CLI / MCP / skill surface change
- [ ] Docs / fixtures / tooling
- [ ] Design change (DECISIONS entry included: D___)

## Gates (all green before review)

- [ ] `npm run build`
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run test:integration`
- [ ] `npm run fixtures:generate` leaves `fixtures/manifests/lab.json` byte-identical
- [ ] `npm run benchmark:quick`
- [ ] `npm run build:skill` leaves `skills/` byte-identical

## Scope & safety

- [ ] Targets touched are owner-authorized fixtures/artifacts only
- [ ] No original artifact bytes are modified (sha256 re-verified in the code path)
- [ ] Execution stays inside the `node --permission` sandbox workers (no host exec, no
      network, no write grants added)
- [ ] No secrets, tokens, or credentials anywhere in the diff
- [ ] New claims are wired to evidence kinds (`verified` requires an independent oracle)
