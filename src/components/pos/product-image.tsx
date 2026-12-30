import { useState } from 'react'
import Image from 'next/image'
import { Utensils } from 'lucide-react'

/** Photo du produit, ou icône quand elle manque ou ne peut pas être chargée (hors connexion). */
export function ProductImage({ url, name }: { url: string | null; name: string }) {
    const [failedUrl, setFailedUrl] = useState<string | null>(null)

    if (!url || url === failedUrl) {
        return (
            <div className="w-full h-full bg-muted flex items-center justify-center">
                <Utensils className="h-8 w-8 text-muted-foreground" />
            </div>
        )
    }
    return <Image src={url} alt={name} width={100} height={100} className="w-full h-full object-cover" unoptimized onError={() => setFailedUrl(url)} />
}
