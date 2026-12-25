import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { DevDemoService } from '../services/dev-demo.service';
import { SupabaseService } from '../services/supabase.service';

export type AppRole = 'store_admin' | 'super_admin';

/**
 * Guard basado en app_metadata.role del JWT de Supabase.
 * En modo desarrollo (ng serve) también permite la vista demo si fue activada en /login.
 */
export function roleGuard(allowedRoles: AppRole[]): CanActivateFn {
  return async () => {
    const router = inject(Router);
    const supabase = inject(SupabaseService);
    const demo = inject(DevDemoService);

    const demoRole = demo.enabled ? demo.activeRole() : null;
    if (demoRole && allowedRoles.includes(demoRole)) {
      return true;
    }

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
