# Consumer rules: applied to the apps that use the library when they're minified.

# React Native's scroll views keep whether they page (and, for the nested one, whether they scroll) in private
# fields, which GSAViews reads by reflection. Their names changed with React Native's move to Kotlin.
-keepclassmembers class com.facebook.react.views.scroll.ReactScrollView {
  boolean pagingEnabled;
  boolean mPagingEnabled;
}
-keepclassmembers class com.facebook.react.views.scroll.ReactHorizontalScrollView {
  boolean pagingEnabled;
  boolean mPagingEnabled;
}
-keepclassmembers class com.facebook.react.views.scroll.ReactNestedScrollView {
  boolean pagingEnabled;
  boolean scrollEnabled;
}

# React Native (0.87+) keeps a skewed view's transform in a tag; GSAViews looks the tag's id up by reflection.
-keep class com.facebook.react.R$id {
  int skew_animation_matrix;
}
