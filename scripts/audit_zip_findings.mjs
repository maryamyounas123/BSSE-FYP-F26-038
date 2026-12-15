import fs from 'node:fs'
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
console.log('Next.js version:', pkg.dependencies?.next)
console.log('Scripts:', pkg.scripts)
if (fs.existsSync('solver-service/Dockerfile')) {
  console.log('--- solver-service/Dockerfile ---')
  console.log(fs.readFileSync('solver-service/Dockerfile', 'utf8'))
}
if (fs.existsSync('src/proxy.ts')) {
  console.log('--- src/proxy.ts ---')
  console.log(fs.readFileSync('src/proxy.ts', 'utf8'))
}
