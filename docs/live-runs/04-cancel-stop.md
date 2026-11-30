# Scenario 4: Live Cancel via Stop Endpoint

## Run Metadata
- **Outcome**: CANCELLED
- **Stop Latency (ms)**: 3
- **Wall Time (ms)**: 491
- **DAG Recorded Cancellation Node**: true
- **Total DAG Nodes**: 2

## Redacted SSE Transcript
```json
[
  {
    "type": "session_start",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491483,
    "actorUid": "live-verifier-user"
  },
  {
    "type": "skill_loaded",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491969,
    "skills": [
      "security-audit"
    ],
    "tokensSaved": 833,
    "activeBodyTokens": 298
  },
  {
    "type": "state_change",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491969,
    "state": "THINKING",
    "step": 0
  },
  {
    "type": "model_routed",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491969,
    "provider": "nim",
    "model": "nvidia/nemotron-3.5-lightning-30b-a3b",
    "reason": "complex multi-step reasoning/planning heuristic"
  },
  {
    "type": "state_change",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491973,
    "state": "CANCELLED",
    "step": 0
  },
  {
    "type": "cancelled",
    "sessionId": "cf02a951-bff4-4e92-bd0d-6b219c177d71",
    "runId": "e6e2fbe6-5e72-40ab-a725-bc20517d475f",
    "timestamp": 1796023491973,
    "reason": "Cancelled by user",
    "step": 0,
    "headNodeId": "c5f52518-fd41-49fb-b225-29ee8f823f1f"
  }
]
```
