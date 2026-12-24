import {readFile, writeFile} from 'node:fs/promises'
import {stripTypeScriptTypes} from 'node:module'

// Native ES modules for the static host. Node 24, no client-side transpiler.
for (const name of ['playback','account']) {
  const input = await readFile(new URL('./src/'+name+'.ts',import.meta.url), 'utf8')
  const js = stripTypeScriptTypes(input, {mode:'transform'})
  await writeFile(new URL('./dist/'+name+'.js',import.meta.url), '// Built from src/'+name+'.ts with node build.mjs\n'+js)
}
