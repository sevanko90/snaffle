# The regression suite's image: the dev image's Node, plus Playwright's Chromium and the system
# libraries it needs. Same Node and Debian as the dev container, so the server's native SQLite
# module (in the shared node_modules volumes) works here too.
FROM mcr.microsoft.com/devcontainers/typescript-node:26
# Keep in step with @playwright/test in e2e/package.json.
ARG PLAYWRIGHT_VERSION=1.65.2
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
  && chmod -R a+rX /ms-playwright
