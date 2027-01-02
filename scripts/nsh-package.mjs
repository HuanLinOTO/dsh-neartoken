import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'

const artifact = 'lib/index.nshpkg'
const staged = 'index.nshpkg'
const host = 'dev.dshnsh.app'
const api = '1.0'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const config = JSON.parse(readFileSync('nsh.json', 'utf8'))

function verify(path) {
  if (statSync(path).size > 8 * 1024 * 1024) throw new Error('NSH extension exceeds the host limit of 8 MiB')
  const result = execFileSync('nsh', ['verify', path, '--root', 'root.pub'], { encoding: 'utf8' })
  const expected = 'valid: ' + config.id + ' (an extension of ' + host + ', API ' + api + ') ' + version + ' (build ' + config.build + '),'
  if (!result.startsWith(expected)) throw new Error('Unexpected NSH package. Rebuild with the current manifest. Got ' + result)
  console.log(result.trim())
}

const [, , command, ...args] = process.argv
if (config.version !== version) throw new Error('Synchronize the versions in nsh.json and package.json')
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
  case 'stage':
    verify(artifact)
    // The NSH loader resolves only the package root. Never overwrite a legacy local build.
    copyFileSync(artifact, staged, constants.COPYFILE_EXCL)
    break
  case 'clean':
    if (readFileSync(staged).equals(readFileSync(artifact))) rmSync(staged)
    break
  default:
    throw new Error('Expected build, verify, stage or clean')
}
