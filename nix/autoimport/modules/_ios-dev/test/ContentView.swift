import SwiftUI
import os

// The app loop.sh drives. "Clear" crashes on an empty list, on purpose.
struct ContentView: View {
    @State private var draft = ""
    @State private var items: [String] = []
    @State private var bought: Set<String> = []
    private let log = Logger(subsystem: "com.jeanlucthumm.Groceries", category: "list")

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack {
                        TextField("Add an item", text: $draft)
                            .accessibilityIdentifier("draft")
                        Button("Add", action: add)
                    }
                }
                Section("\(items.count - bought.count) to buy") {
                    ForEach(items, id: \.self) { item in
                        Toggle(item, isOn: Binding(
                            get: { bought.contains(item) },
                            set: { on in if on { bought.insert(item) } else { bought.remove(item) } }
                        ))
                    }
                }
            }
            .navigationTitle("Groceries")
            .toolbar {
                Button("Clear") {
                    print("clearing, first was \(items[0])")
                    items = []
                    bought = []
                }
            }
        }
    }

    private func add() {
        print("added \(draft)")
        log.info("list has \(items.count + 1) items")
        items.append(draft)
        draft = ""
    }
}
