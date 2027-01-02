import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const artifact = 'lib/index.nshpkg'
const host = 'dev.dshnsh.app'
const api = '1.0'
const { version, dshNsh } = JSON.parse(readFileSync('package.json', 'utf8'))
const config = JSON.parse(readFileSync('nsh.json', 'utf8'))

function verify(path) {
  if (statSync(path).size > 8 * 1024 * 1024) throw new Error('NSH extension exceeds the host limit of 8 MiB')
  const dir = mkdtempSync(join(tmpdir(), 'neartoken-verify-'))
  try {
    const root = join(dir, 'root.pub')
    writeFileSync(root, dshNsh.root + '\n')
    const result = execFileSync('nsh', ['verify', path, '--root', root], { encoding: 'utf8' })
    const expected = 'valid: ' + config.id + ' (an extension of ' + host + ', API ' + api + ') ' + version + ' (build ' + config.build + '),'
    if (!result.startsWith(expected)) throw new Error('Unexpected NSH package. Rebuild with the current manifest. Got ' + result)
    console.log(result.trim())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const [, , command, ...args] = process.argv
if (config.version !== version) throw new Error('Synchronize the versions in nsh.json and package.json')
if (dshNsh.id !== config.id || dshNsh.extension !== './' + artifact) throw new Error('Invalid dshNsh id or extension path')
if (typeof dshNsh.root !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(dshNsh.root) || Buffer.from(dshNsh.root, 'base64').toString('base64') !== dshNsh.root) {
  throw new Error('Set package.json dshNsh.root to the Base64 release root public key before building or publishing')
}
switch (command) {
  case 'build': {
    mkdirSync('lib', { recursive: true })
    const output = artifact + '.tmp-' + process.pid
    try {
      execFileSync('nsh', ['publish', '.', '--extension', '--host', host, '--api', api, '-o', output, ...args], { stdio: 'inherit' })
      verify(output)
      renameSync(output, artifact)
    } finally {
      rmSync(output, { force: true })
    }
    break
  }
  case 'verify':
    verify(artifact)
    break
  default:
    throw new Error('Expected build or verify')
}
