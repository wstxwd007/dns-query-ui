# Security policy

## Reporting
Report suspected vulnerabilities privately to the repository owner through GitHub Security Advisories where enabled, or a private owner contact. Do not publish exploit details or private DNS samples in public issues.

## Protected assets
- DNS logs, device/client identifiers, settings databases, archive data and backups under /data.
- DQI publisher private keys, owner trust anchors and signed channel material.
- GitHub Actions secrets, Docker Hub credentials and immutable release artifacts.

## Required controls
- Never commit secrets, production logs or real customer/home-network data.
- Verify DQI signatures, trust anchor, content digest, sequence, scope and validity before accepting publisher data. Hashes alone are not signatures.
- Preserve Schema 4111 and the existing authorization boundary; a valid signature is not by itself authorization to enable a feature.
- Keep CI permissions least-privilege. Registry credentials are used only by the dedicated main-branch candidate workflow; PR jobs must not receive publishing credentials.
- Pin delivery records to commit/tree and OCI digest, not a mutable tag alone.

## Incident handling
Stop publication/deployment, preserve logs and artifacts, rotate exposed credentials/keys through the owner-controlled process, and document affected commit, image digest, data scope and recovery steps. Do not delete historical evidence.
