# AI Video Studio

A deployable Node.js website for prompt-to-video generation using the LTX-2.5 Fast text-to-video model through fal.ai.

## Features
- Text prompt input
- Duration selector from 6 seconds to 5 minutes
- Portrait (9:16) and landscape (16:9)
- 720p / 1080p / 1440p / 2160p resolution options (subject to provider support)
- Synchronized AI audio toggle
- Background job status and progress
- MP4 preview and download
- Longer videos generated as multiple clips and concatenated with FFmpeg
- API key stored server-side, never in browser code

## Important model limits
The configured LTX-2.5 Fast endpoint currently accepts individual clips of 6, 8, 10, 12, 14, 16, 18 or 20 seconds. The website handles longer requested durations by generating multiple clips and joining them. This can use significantly more provider credits and can take longer. The model's API supports audio generation in the same pass. Actual quality, aspect ratios and resolution availability are determined by the provider/model.

## 1. Get your API key
Create an account at https://fal.ai, open your dashboard and create an API key. Video generation is usage-billed; check the provider's current pricing before generating.

## 2. Deploy to Render
1. Upload this project to a new GitHub repository.
2. Sign in to https://render.com and choose **New + → Blueprint**.
3. Connect your GitHub repository. Render reads `render.yaml`.
4. In the service environment settings, add `FAL_KEY` with your fal.ai API key.
5. Deploy. Render provides your public website URL.

The Blueprint provisions a persistent disk for generated MP4 files. Persistent disks and the selected Render plan may be paid.

## 3. Run locally
- Install Node.js 20 or newer.
- Run `npm install`
- Copy `.env.example` to `.env` and set `FAL_KEY`
- Run `npm start`
- Open http://localhost:3000

## Security
Never commit `.env` or expose `FAL_KEY` in public browser JavaScript. Add authentication and usage limits before opening this publicly to other users. The included job queue is in-memory and intended for a single-instance personal deployment; a production multi-user service should use a persistent job queue and user accounts.
