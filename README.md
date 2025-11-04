Here’s a ready-to-commit README.md section for your GitHub repo, describing the download-storyblok-assets.js script in a clean and professional format:

⸻

🍋 Storyblok Asset Downloader

A Node.js CLI utility to bulk download all assets from a Storyblok￼ space, including folder structures.
It leverages the Storyblok Management API with built-in pagination, rate-limit handling, and concurrent downloads.

✨ Features
	•	🔁 Downloads all assets and nested folders from a Storyblok space
	•	🧩 Handles API pagination and rate limits automatically
	•	⚡ Adjustable concurrency (--concurrency flag) for faster downloads
	•	🚫 Skips already-downloaded files to avoid duplicates
	•	✅ Validates API responses with Zod￼
	•	🧠 Includes retry logic for transient HTTP errors (429, 5xx)
	•	💾 Saves assets with safe filenames and preserves folder hierarchy

⸻

⚙️ Requirements
	•	Node.js ≥ 18
	•	Installed dependencies:

npm i undici p-limit zod



⸻

🧠 Environment Variables

Set your Storyblok Management API credentials before running:

STORYBLOK_SPACE_ID=your_space_id
STORYBLOK_OAUTH_TOKEN=your_oauth_token


⸻

🚀 Usage

# Example usage
STORYBLOK_SPACE_ID=123456 STORYBLOK_OAUTH_TOKEN=xxxxx \
node scripts/download-storyblok-assets.js --out ./storyblok_assets --concurrency 6

Arguments:

Flag	Description	Default
--out	Output directory for downloaded assets	./storyblok_assets
--concurrency	Number of parallel downloads	6
--perPage	Items per API page	100


⸻

📦 Example Output

Found 642 assets. Starting downloads…
Downloaded 642/642. Success: 642, Failed: 0, Output: ./storyblok_assets


⸻

🧰 File Structure

scripts/
  └── download-storyblok-assets.js
storyblok_assets/
  ├── images/
  ├── icons/
  └── ...
