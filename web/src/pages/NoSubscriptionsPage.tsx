import { ExternalLink, PackageOpen } from 'lucide-react';
import type { Tenancy } from '@/api/types';
import { PageHeader } from '@/components/PageHeader';

/**
 * Lo que ve una organizacion sin herramientas contratadas (o un usuario sin
 * organizacion). No es un error: es el catalogo vacio, con el camino para
 * contratar.
 */
export function NoSubscriptionsPage({ tenancy }: { tenancy: Tenancy }) {
  const noOrganization = !tenancy.activeOrganizationId;
  const title = noOrganization
    ? 'Tu cuenta aun no pertenece a ninguna organizacion'
    : 'Tu organizacion no tiene herramientas activas';
  const detail = tenancy.crossOrganization
    ? 'Esta organizacion no tiene suscripciones vigentes. Elige otra o vuelve a la vista global.'
    : noOrganization
      ? 'Contrata una herramienta en orcalabs.mx para crear tu organizacion, o pide a tu administrador que te invite a la suya.'
      : 'Cuando contrates una herramienta aparecera aqui, junto con sus eventos y su reporte de auditoria.';

  return (
    <>
      <PageHeader eyebrow="Catalogo" title="Sin herramientas contratadas" />
      <div className="grid place-items-center p-10">
        <div className="max-w-md rounded-md border border-border bg-surface px-6 py-8 text-center">
          <PackageOpen className="mx-auto h-8 w-8 text-faint" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-medium text-text">{title}</h2>
          <p className="mt-1 text-2xs text-muted">{detail}</p>
          {!tenancy.crossOrganization && (
            <a
              href={tenancy.purchaseUrl}
              className="mt-5 inline-flex items-center gap-1.5 rounded bg-brass px-3 py-1.5 text-2xs font-medium text-bg hover:opacity-90"
            >
              Contratar herramientas
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </>
  );
}
