import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SupabaseService } from '../services/supabase.service';

export type AppRole = 'store_admin' | 'super_admin';

/**
 * Guard basado en app_metadata.role del JWT de Supabase.
 * Redirige a '/' si el usuario no tiene sesión o no posee el rol requerido.
 */
export function roleGuard(allowedRoles: AppRole[]): CanActivateFn {
  return async () => {
    const router = inject(Router);
    const supabase = inject(SupabaseService) as unknown as {
      client?: { auth: { getSession: () => Promise<{ data: { session: { user?: { app_metadata?: { role?: string } } } | null } }> } };
    };

    try {
      const sessionRes = await supabase.client?.auth.getSession();
      const role = sessionRes?.data?.session?.user?.app_metadata?.role as AppRole | undefined;
      if (role && allowedRoles.includes(role)) {
        return true;
      }
    } catch {
      // Fallback seguro: denegar acceso
    }

    return router.createUrlTree(['/']);
  };
}
