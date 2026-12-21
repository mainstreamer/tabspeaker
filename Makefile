# TabSpeaker - Read It To Me: Chrome extension that reads articles aloud with Kokoro running inside the browser.
# No server: the voice model is downloaded once by the browser and runs on WebGPU or WebAssembly.

EXT         := extension

.DEFAULT_GOAL := help
.PHONY: help engine check zip chromium clean

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*## "}{printf "  \033[1m%-10s\033[0m %s\n", $$1, $$2}'

engine: ## Rebuild the voice engine (extension/vendor/kokoro/) from engine/ (needs npm)
	cd engine && npm ci --no-audit --no-fund && node build.mjs

check: ## Validate the manifest, referenced files and script syntax
	node tools/check.mjs $(EXT)

zip: check ## Package for the Chrome Web Store into dist/<name>-<version>.zip
	@mkdir -p dist
	@v=$$(node -p 'require("./$(EXT)/manifest.json").version'); out=dist/tabspeaker-$$v.zip; \
	  rm -f $$out; (cd $(EXT) && zip -qr -X ../$$out . -x '.*'); \
	  echo "$$out ($$(du -h $$out | cut -f1))"

chromium: ## Launch Chromium with the extension in a throwaway profile
	@profile=$$(mktemp -d); echo "profile: $$profile"; \
	chromium-browser --user-data-dir="$$profile" --no-first-run \
	  --disable-extensions-except="$(CURDIR)/$(EXT)" --load-extension="$(CURDIR)/$(EXT)"

clean: ## Remove built packages
	rm -rf dist
