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
