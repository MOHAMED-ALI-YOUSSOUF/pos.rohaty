import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Généré à chaque build : son contenu change avec la version, ce qui permet aux
// caisses ouvertes en permanence de détecter une mise à jour.
export const dynamic = 'force-static'

export async function GET() {
    const source = await readFile(join(process.cwd(), 'src/app/sw.js/service-worker.js'), 'utf8')

    return new Response(source.replace('__APP_VERSION__', process.env.APP_VERSION!), {
        headers: {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
    })
}
