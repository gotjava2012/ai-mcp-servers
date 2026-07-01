FROM node:20-slim

RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --production

COPY index.js ./

RUN mkdir -p /repos

ENV PORT=3001
ENV REPOS_DIR=/repos

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:3001/health').then(r=>{process.exit(r.ok?0:1)}).catch(()=>process.exit(1))"

CMD ["node", "index.js"]
