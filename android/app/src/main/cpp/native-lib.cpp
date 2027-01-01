#include <jni.h>
#include <string>
#include <cstdlib>
#include <cstring>
#include <pthread.h>
#include <unistd.h>
#include <android/log.h>

#include "node.h"
#include "rn-bridge.h"

// Cached JNI environment of the thread that starts Node (valid on that thread).
static JNIEnv *cacheEnvPointer = nullptr;
static jobject pluginRef = nullptr;

extern "C" JNIEXPORT void JNICALL
Java_com_openandroid_app_NodeBridgePlugin_nativeSendMessage(
        JNIEnv *env,
        jobject /* this */,
        jstring channelName,
        jstring msg) {
    const char *nativeChannelName = env->GetStringUTFChars(channelName, 0);
    const char *nativeMessage = env->GetStringUTFChars(msg, 0);
    rn_bridge_notify(nativeChannelName, nativeMessage);
    env->ReleaseStringUTFChars(channelName, nativeChannelName);
    env->ReleaseStringUTFChars(msg, nativeMessage);
}

static void rcv_message(const char *channel_name, const char *msg) {
    JNIEnv *env = cacheEnvPointer;
    if (!env || !pluginRef) return;
    jclass cls = env->GetObjectClass(pluginRef);
    if (!cls) return;
    jmethodID mid = env->GetStaticMethodID(
            cls, "onNodeMessage", "(Ljava/lang/String;Ljava/lang/String;)V");
    if (mid) {
        jstring java_channel_name = env->NewStringUTF(channel_name);
        jstring java_msg = env->NewStringUTF(msg);
        env->CallStaticVoidMethod(cls, mid, java_channel_name, java_msg);
        env->DeleteLocalRef(java_channel_name);
        env->DeleteLocalRef(java_msg);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
        }
    }
    env->DeleteLocalRef(cls);
}

// Redirect stdout and stderr to logcat.
static int pipe_stdout[2];
static int pipe_stderr[2];
static pthread_t thread_stdout;
static pthread_t thread_stderr;
static const char *ADBTAG = "NODEJS-MOBILE";

static void *thread_stderr_func(void *) {
    ssize_t redirect_size;
    char buf[2048];
    while ((redirect_size = read(pipe_stderr[0], buf, sizeof buf - 1)) > 0) {
        if (buf[redirect_size - 1] == '\n') --redirect_size;
        buf[redirect_size] = 0;
        __android_log_write(ANDROID_LOG_ERROR, ADBTAG, buf);
    }
    return 0;
}

static void *thread_stdout_func(void *) {
    ssize_t redirect_size;
    char buf[2048];
    while ((redirect_size = read(pipe_stdout[0], buf, sizeof buf - 1)) > 0) {
        if (buf[redirect_size - 1] == '\n') --redirect_size;
        buf[redirect_size] = 0;
        __android_log_write(ANDROID_LOG_INFO, ADBTAG, buf);
    }
    return 0;
}

static int start_redirecting_stdout_stderr() {
    setvbuf(stdout, 0, _IONBF, 0);
    pipe(pipe_stdout);
    dup2(pipe_stdout[1], STDOUT_FILENO);

    setvbuf(stderr, 0, _IONBF, 0);
    pipe(pipe_stderr);
    dup2(pipe_stderr[1], STDERR_FILENO);

    if (pthread_create(&thread_stdout, 0, thread_stdout_func, 0) == -1) return -1;
    pthread_detach(thread_stdout);
    if (pthread_create(&thread_stderr, 0, thread_stderr_func, 0) == -1) return -1;
    pthread_detach(thread_stderr);
    return 0;
}

// node's libUV requires all arguments to be in contiguous memory.
extern "C" JNIEXPORT jint JNICALL
Java_com_openandroid_app_NodeBridgePlugin_nativeStartNode(
        JNIEnv *env,
        jobject thiz,
        jobjectArray arguments,
        jstring modulesPath,
        jboolean redirectOutputToLogcat) {
    const char *path_path = env->GetStringUTFChars(modulesPath, 0);
    setenv("NODE_PATH", path_path, 1);
    env->ReleaseStringUTFChars(modulesPath, path_path);

    jsize argument_count = env->GetArrayLength(arguments);

    int c_arguments_size = 0;
    for (int i = 0; i < argument_count; i++) {
        jstring arg = (jstring) env->GetObjectArrayElement(arguments, i);
        const char *arg_utf = env->GetStringUTFChars(arg, 0);
        c_arguments_size += (int) strlen(arg_utf) + 1;
        env->ReleaseStringUTFChars(arg, arg_utf);
        env->DeleteLocalRef(arg);
    }

    char *args_buffer = (char *) calloc(c_arguments_size, sizeof(char));
    char *argv[argument_count];
    char *current_args_position = args_buffer;

    for (int i = 0; i < argument_count; i++) {
        jstring arg = (jstring) env->GetObjectArrayElement(arguments, i);
        const char *arg_utf = env->GetStringUTFChars(arg, 0);
        strcpy(current_args_position, arg_utf);
        argv[i] = current_args_position;
        current_args_position += strlen(arg_utf) + 1;
        env->ReleaseStringUTFChars(arg, arg_utf);
        env->DeleteLocalRef(arg);
    }

    // argv: [0]=node, [1]=main.js, [2]=workspace dir, [3]=data dir
    if (argument_count > 3) {
        setenv("HOME", argv[3], 1);
        setenv("TMPDIR", argv[3], 1);
    }

    if (pluginRef == nullptr) {
        pluginRef = env->NewGlobalRef(thiz);
    }
    rn_register_bridge_cb(&rcv_message);
    cacheEnvPointer = env;

    if (redirectOutputToLogcat) {
        if (start_redirecting_stdout_stderr() == -1) {
            __android_log_write(ANDROID_LOG_ERROR, ADBTAG,
                                "Couldn't start redirecting stdout and stderr to logcat.");
        }
    }

    return (jint) node::Start(argument_count, argv);
}
