import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import { api } from '@/api/client';
import type { Organization, Tenancy } from '@/api/types';

/** Valor del `<select>` para la vista global (sin filtro de organizacion). */
const GLOBAL = '__global__';

/**
 * Selector de organizacion activa.
 *
 *   cliente        -> sus organizaciones; solo aparece si tiene mas de una.
 *   equipo interno -> "Todas las organizaciones" mas cualquier organizacion de la
 *                     plataforma, para ver exactamente lo que ve ese cliente.
 *
 * El cambio reescribe la cookie de sesion en el servidor y despues se invalida
 * TODA la cache: cada pantalla depende del alcance, y mostrar un dato de la
 * organizacion anterior un segundo seria una fuga.
 */
export function OrganizationSwitcher({ tenancy }: { tenancy: Tenancy }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = useQuery({
    queryKey: ['organizations'],
    queryFn: api.organizations,
    enabled: tenancy.crossOrganization,
    staleTime: 5 * 60_000,
  });

  const options: Organization[] = tenancy.crossOrganization
    ? (all.data?.organizations ?? tenancy.organizations)
    : tenancy.organizations;

  // El activo debe estar en la lista aunque la lista global aun no cargue.
  const active = tenancy.activeOrganizationId;
  const withActive =
    active && !options.some((o) => o.id === active) ? [...options, { id: active, name: active }] : options;

  if (!tenancy.crossOrganization && withActive.length <= 1) {
    const only = withActive[0];
    return only ? (
      <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-2xs text-muted">
        <Building2 className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
        <span className="truncate">{only.name}</span>
      </div>
    ) : null;
  }

  async function change(value: string) {
    setPending(true);
    setError(null);
    try {
      await api.switchOrganization(value === GLOBAL ? null : value);
      await queryClient.invalidateQueries();
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'no se pudo cambiar');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="border-b border-border px-3 py-2">
      <label className="flex items-center gap-2">
        <Building2 className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
        <span className="sr-only">Organizacion activa</span>
        <select
          value={active ?? GLOBAL}
          disabled={pending}
          onChange={(event) => void change(event.target.value)}
          className="min-w-0 flex-1 rounded border border-border bg-bg px-2 py-1 text-2xs text-text focus:border-brass/60 focus:outline-none disabled:opacity-60"
        >
          {tenancy.crossOrganization && <option value={GLOBAL}>Todas las organizaciones</option>}
          {withActive.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="mt-1 text-2xs text-danger">{error}</p>}
    </div>
  );
}
