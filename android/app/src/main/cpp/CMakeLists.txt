cmake_minimum_required(VERSION 3.22.1)
project(nodebridge CXX)

add_library(nodebridge SHARED native-lib.cpp rn-bridge.cpp)

target_compile_features(nodebridge PRIVATE cxx_std_20)

include_directories(
    ${CMAKE_CURRENT_SOURCE_DIR}/libnode/include/node
    ${CMAKE_CURRENT_SOURCE_DIR}
)

add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES
    IMPORTED_LOCATION ${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so
)

find_library(log-lib log)

target_link_libraries(nodebridge node ${log-lib})
