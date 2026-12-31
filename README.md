# FirstPatch

[Open FirstPatch](https://firstpatch.onrender.com) · [Service readiness](https://firstpatch.onrender.com/ready)

Find an open-source contribution from an npm package or public GitHub repository. Try **vite**, choose **Testing**, and select **Find issues**. Expand a suggested first step, read the contribution guide, and check the issue comments before volunteering. Copy a plan or download the shortlist.

## Run locally

Use Node.js 22. There are no external packages to install.

```sh
node FirstPatch.mjs --test
node FirstPatch.mjs
```

Open http://127.0.0.1:4173. The offline suite uses simulated responses.

## How the shortlist works

FirstPatch resolves npm packages to GitHub and checks up to 100 recently updated issues and pull requests. It excludes pull requests, assigned, closed and locked issues. A beginner label adds eight points, an interest match adds four, help wanted adds two, and recent activity adds one. Up to five matches appear. An unassigned issue may have a volunteer. Some repositories cover multiple packages.

## Produck

Public mode uses npm and GitHub directly. For router mode, configure PRODUCK_API_KEY privately in the server environment using [Produck Quickstart](https://agentic.tryproduck.com/quickstart). Confirm free usage is available before enabling it. Never put credentials in source control. Local Codex pairing does not transfer a key to Render.

```sh
node FirstPatch.mjs --mcp-check
node FirstPatch.mjs --doctor
```

The first command checks MCP discovery and calls search and execute with small computations. The second checks discovery and fetches octocat/Hello-World via Produck REST. During scans, the app uses MCP discovery and Produck REST route search and execution for GitHub. The npm lookup stays direct. Require Produck for all GitHub calls to prevent fallback. Expand the trace to verify actual routing.

## Deployment

Render runs the offline suite before starting the Node server on the assigned port. The Free web service uses no persistent disk or database. The readiness endpoint checks the server only. Public scans share a 15-request budget per minute for uncached requests with up to three concurrent requests. Results can be cached for two minutes and router status for 30 seconds. Public provider quotas may limit requests sooner. Only enter public names.
