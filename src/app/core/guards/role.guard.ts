import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SupabaseService } from '../services/supabase.service';

export type AppRole = 'store_admin' | 'super_admin';

/**
 * Guard estricto basado en app_metadata.role verificado contra Supabase Auth (`getUser()`).
 * Redirige a '/login' si no hay sesión o a '/' si el rol no está autorizado.
 */
export function roleGuard(allowedRoles: AppRole[]): CanActivateFn {
  return async () => {
    const router = inject(Router);
    const supabase = inject(SupabaseService);

    try {
      const { role } = await supabase.getSessionRole();
      if (role && allowedRoles.includes(role as AppRole)) {
        return true;
      }
      if (!role) {
        return router.createUrlTree(['/login']);
      }
    } catch {
      return router.createUrlTree(['/login']);
    }

    return router.createUrlTree(['/']);
  };
}
