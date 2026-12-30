import { Routes } from '@angular/router';
import { roleGuard } from './core/guards/role.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./features/storefront/storefront.component').then((m) => m.StorefrontComponent)
  },
  {
    path: 't/:storeSlug',
    loadComponent: () =>
      import('./features/storefront/storefront.component').then((m) => m.StorefrontComponent)
  },
  {
    path: 'p/:productId',
    loadComponent: () =>
      import('./features/storefront/storefront.component').then((m) => m.StorefrontComponent)
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./features/auth/login.component').then((m) => m.LoginComponent)
  },
  {
    path: 'tienda-admin',
    canActivate: [roleGuard(['store_admin'])],
    loadComponent: () =>
      import('./features/store-admin/store-admin.component').then((m) => m.StoreAdminComponent)
  },
  {
    path: 'super-admin',
    canActivate: [roleGuard(['super_admin'])],
    loadComponent: () =>
      import('./features/super-admin/super-admin.component').then((m) => m.SuperAdminComponent)
  },
  {
    path: 'super-admin/mi-tienda',
    canActivate: [roleGuard(['super_admin'])],
    loadComponent: () =>
      import('./features/store-admin/store-admin.component').then((m) => m.StoreAdminComponent)
  },
  {
    path: '**',
    redirectTo: ''
  }
];
