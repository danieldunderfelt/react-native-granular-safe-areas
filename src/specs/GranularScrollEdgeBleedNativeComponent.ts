import {
  codegenNativeComponent,
  type CodegenTypes,
  type HostComponent,
  type ViewProps,
} from 'react-native';

export interface NativeProps extends ViewProps {
  /**
   * Whether the nearest child `UIScrollView` should widen into the iPhone Duo's vertical bar safe area while keeping
   * its content aligned inside the safe area. Defaults to `true`.
   */
  enabled?: CodegenTypes.WithDefault<boolean, true>;
}

export default codegenNativeComponent<NativeProps>(
  'GranularScrollEdgeBleedView',
  { excludedPlatforms: ['android'] }
) as HostComponent<NativeProps>;
