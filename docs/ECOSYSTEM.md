# DataCert AI Ecosystem

DataCert's local AI stack is split across three focused systems:

| System | Role | Owns |
| --- | --- | --- |
| AI Model DB | Registry and directory | Models, providers, capabilities, pricing, benchmarks, MCP servers, skills, install metadata |
| Context Engine | Context control plane | Memory, rules, skills, modes, generated context, cross-tool deployment |
| DRAM | Runtime orchestration layer | API daemons, local models, hosted model calls, process health, routing, logs, queues |

The short version:

> AI Model DB knows what exists. Context Engine decides what context is active. DRAM runs and routes the systems that execute it.

## DRAM's Boundary

DRAM is the front end for every agent in the stack (see [ETHOS.md](ETHOS.md)). It owns execution for the ecosystem:

- model/API daemon lifecycle
- local runtime health
- routing and fallback
- job queues
- logs and process status
- GPU/API budget awareness

DRAM should run and monitor systems. It should not duplicate AI Model DB's registry role or Context Engine's source-of-truth context management.

## Relationship to the Other Repos

AI Model DB provides registry knowledge. Context Engine provides the active context and generated tool instructions. DRAM routes work to the available runtimes and reports execution health back to the user.

```text
AI Model DB -> Context Engine -> DRAM
     |              |              |
 registry      active context   execution
```