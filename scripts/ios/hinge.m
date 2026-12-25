// CI: folds and turns an iPhone Duo simulator (simctl has no command for either). Built for the simulator
// and run inside it with "simctl spawn"; it sends the event of Device Hub's hinge slider and orientation picker.
// The event (usage page 0xFF61, usage 0x5B and its four keys) as found by Artem Novichkov's hinge
// (https://github.com/artemnovichkov/hinge, MIT License, Copyright (c) 2026 Artem Novichkov).
//   hinge set <0-180>        hinge orient <portrait|landscape-left|landscape-right>
#import <Foundation/Foundation.h>
#include <mach/mach_time.h>

typedef struct __IOHIDEvent *HIDEvent;
typedef struct __IOHIDEventSystemClient *HIDClient;
extern HIDEvent IOHIDEventCreateVendorDefinedEvent(CFAllocatorRef, uint64_t time, uint32_t page, uint32_t usage, uint32_t version, const uint8_t *data, CFIndex length, uint32_t options);
extern HIDClient IOHIDEventSystemClientCreateWithType(CFAllocatorRef, int type, CFDictionaryRef);
extern void IOHIDEventSystemClientDispatchEvent(HIDClient, HIDEvent);
extern CFDataRef IOCFSerialize(CFTypeRef, CFOptionFlags);

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 64;
        BOOL angle = strcmp(argv[1], "set") == 0;
        NSDictionary *payload = @{
            @"provider": @"com.apple.Virtualization.VirtualMachines",
            @"source": angle ? @"hinge-slider-control" : @"orientation-picker-control",
            @"type": angle ? @"range" : @"enum",
            @"value": angle ? (id)@(atof(argv[2])) : (id)@(argv[2]),
        };
        HIDClient client = IOHIDEventSystemClientCreateWithType(NULL, 4, NULL);
        NSData *data = CFBridgingRelease(IOCFSerialize((__bridge CFTypeRef)payload, 1));
        if (!client || !data) return 1;
        HIDEvent event = IOHIDEventCreateVendorDefinedEvent(NULL, mach_absolute_time(), 0xFF61, 0x5B, 0, data.bytes, data.length, 0);
        if (!event) return 1;
        IOHIDEventSystemClientDispatchEvent(client, event);
        // Time for the event to leave before the process ends.
        usleep(200000);
        printf("hinge %s %s\n", argv[1], argv[2]);
    }
    return 0;
}
