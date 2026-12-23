# OurHome Netlify Network Probe

This directory is an isolated, read-only connectivity test. It does not proxy requests, read environment variables, connect to Supabase, access Render, or read/write OurHome data.

## Netlify setup

Create a new Netlify site from the GitHub repository `suwu2004/ourhome-frontend`, selecting the branch `netlify-network-probe`.

The repository-root `netlify.toml` sets the build base to this directory, publishes only `public/`, and deploys the function from `netlify/functions/`.

After deployment, test:

- `/` for the static page
- `/.netlify/functions/health` for the serverless function

A successful function response is JSON with `ok: true` and service `ourhome-netlify-network-probe`.

This is only a connectivity probe, not an OurHome API gateway.
