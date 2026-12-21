import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function fakeCLI(cwd, code) {
  writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
    const fs = require('node:fs')
    fs.appendFileSync('calls', JSON.stringify({ args: process.argv.slice(2), input: fs.readFileSync(0, 'utf8') }) + '\\n')
    function answer(text) {
      const messageID = 'final'
      console.log(JSON.stringify({ type: 'step_start', part: { messageID } }))
      console.log(JSON.stringify({ type: 'text', part: { messageID, text } }))
      console.log(JSON.stringify({ type: 'step_finish', part: { messageID, reason: 'stop' } }))
    }
    ${code}
  `, { mode: 0o700 })
}
